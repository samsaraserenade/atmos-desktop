# Atmos Browser

A web browser in an Atmos panel: tabs, an address bar that searches or goes
to an address, bookmarks, history, private tabs, downloads, find in page and
zoom, ads and trackers blocked (like Brave's shields), with a new-tab page
(bookmarks, most visited, what's been blocked) and its settings in Atmos's
own look. Official (first-party), and since Atmos 0.18 built in: an
installer carries it (`core/built-in-extensions.json`), Atmos opens on its
panel, and it can be switched off but not removed (a newer signed package
still updates it).

## How it works

Web pages are **Core's**, not the plugin's. The plugin declares
`"permissions": { "web": true }` (only official, signed extensions can) and
drives pages through `atmos.web` (SDK 1.2, first-party):

- Core's web layer (`core/js/core/web-layer.js`) shows each open tab as a
  `<webview>` of the Atmos page, in the place the panel gives it
  (`atmos.web.setSurface`). The panel's frame is cut away there, so the page
  shows through it, and what the panel draws on purpose over the page
  (suggestions, prompts, find, downloads) stays on top. Atmos's own menus,
  Settings, Task View and glass draw over pages like over anything else.
- The main process (`core/js/core/web-host.cjs`) applies the browser's
  policy (`core/js/core/web-policy.cjs`, unit-tested) to every page,
  whatever the plugin asks: what may load, pop-ups, permissions, downloads,
  certificates, keys. The plugin can ask for a page, never loosen a rule.

The plugin itself is the browser's UI and its memory:

| File | What it is |
|---|---|
| `boot.js` | The background frame: the engine, alive while Atmos runs, so tabs stay open when the panel is switched away and links from Atmos have somewhere to go. |
| `src/engine.js` | Tabs and what their pages are doing, history, bookmarks, site icons, downloads, what pages ask; the views follow its changes. |
| `src/commands.js` | `rev/new-tab`, `rev/tab`, `rev/close-tab` and `rev/browser-settings` in Atmos's command bar. |
| `src/now-playing.js` | What a playing tab shows in Atmos's Now Playing. |
| `panel.js`, `src/ui/*` | The tab strip, toolbar and address bar, the new-tab page (with the settings, `src/ui/settings-view.js`, and the shortcuts), History, the warning and error pages, prompts, find, downloads, menus. |
| `sidebar.js`, `sidebar-bookmarks.js` | The Tabs and Bookmarks widgets. |
| `src/address.js` | What typed text means: an address or a search. |
| `src/tabs.js`, `src/history.js`, `src/bookmarks.js`, `src/store.js` | The tab list, history, bookmarks, and where they're kept. |
| `src/search-engines.json` | The search engines offered (DuckDuckGo by default). |

The panel and widgets find the engine with `atmos.background()` (they share
the plugin's own origin, `"isolation": "origin"`).

**Now Playing** (1.2.0, Atmos 0.21). A tab whose page plays is a session in
Atmos's Now Playing widget, under the tab's id. Core's page preload reports
what the page's Media Session says and its media elements' state; Core
checks it, fetches the artwork as it fetches site icons (no cookies, public
addresses) and draws it again as its own JPEG, and sends it as a `media`
event (`atmos.web`); the engine publishes it (`src/now-playing.js`: the
page's title, artist and artwork, else the tab's title and site icon). The
widget's play/pause, next, previous and seek go back with
`atmos.web.media`, which the preload carries out through the page's own
Media Session handlers where it has them, as Chrome's media controls do,
else on the media element. A tab shows once it has sounded (a muted video
playing by itself never does), always with its site, stays while paused
(and its page isn't put away meanwhile), and goes with a new page, a crash
or the tab closed. A page that starts by itself (not the tab you're on,
nothing done in it just before) is marked `startedByUser: false`, so it
shows only when nothing else plays: no page takes the widget from Music.
Artwork is fetched one at a time per tab (a newer one stops the one
before), four at once in all. Now Playing is a recommended
dependency: it comes with Atmos Browser.

**The new tab in cards** (1.5.1). Bookmarks, Most visited and History are
cards as Browser settings and Browser shortcuts are, each folded or open as
you left it (the lists open at first), from the top left of the page; the
settings card's icon is a cog.

**Set as Wallpaper** (1.5.0, after Atmos 0.24.0). A right-click on a
page's image offers it (`atmos.web.wallpaper`): Core fetches the image
again as it fetches site icons (no cookies, public addresses only, each
redirect checked, at most 64 MB, a minute), or reads it from its `data:`
address, checks by its first bytes that it's a PNG, JPEG, GIF, WebP, AVIF
or BMP image of at most 20,000 pixels a side and 100 million in all, and
Atmos's page makes it the wallpaper as your own, like a pasted one. A
still image is decoded in a sandboxed page of Core's, as site icons are,
and Atmos's page gets Core's PNG of its pixels, never the site's bytes.
An animation (a GIF, APNG, animated WebP or AVIF sequence) is decoded
there too, frame by frame, and Chromium's encoder makes it a VP9 video,
which Core writes as a WebM and Atmos plays as a video wallpaper, looping
(at most a minute, 3,600 frames and 256 MB; scaled down to 4K; what was
see-through is the desktop's colour). It's kept in Atmos's own folder
(`wallpaper-video/`) while it's the wallpaper. An image only signed-in
users see isn't fetched, nor one on your own network from a page
elsewhere (the tab says why); a page's own `blob:` images aren't offered.
On an older Atmos the item isn't there. Not yet: Settings' Restore
previous after it. A name is fetched from
the addresses Core checked, however it resolves by then.

## What it keeps, and where

- **Tabs** (ordinary ones only): in `atmos.state`, restored at start. They
  load lazily: nothing loads until the panel shows, then only the tab you're
  on; the others load when you go to them.
- **History, bookmarks, site icons**: in IndexedDB in the plugin's own
  origin (`atmos-browser`). History keeps 90 days, 20,000 addresses at most.
- **Cookies, site data, cache**: Core's, in the browser's own session
  (`persist:atmos-browser`), apart from Atmos and from every extension.
  Cookies are encrypted on disk with Windows' own keys, as Chrome's are
  (Atmos 0.19.2).
- **Site permissions, shields and per-site zoom**: Core's, in
  `browser/sites.json` in Atmos's user data.
- **The ad blocker's lists and engine**: Core's, in `browser/adblock/`
  (about 15 MB), with the total it has blocked (ordinary tabs only).
- **Private tabs** keep nothing: their session (`atmos-browser-private`) is
  in memory, shared by the private tabs open at a time and cleared when the
  last one closes. No history, no restored tabs, zoom and permission answers
  for that session only. Files you download from them stay.

Tabs you haven't used for a while (30 minutes by default) or past the most
kept loaded (10) are **put away**: the page closes, the tab keeps its place,
address, title and icon, and loads again when you go back to it. A put-away
tab starts a new back/forward list. Tabs playing sound, asking something, in
fullscreen or private aren't put away.

A page using more than 2 GB of memory (X in a long session reached 14 GB)
is put away at once if it's in the background, and says why when you go
back to it; the tab you're on says how much it's using, with **Reload** to
give it back. (Atmos 0.19.2 measures it; on an older Atmos nothing is said.)

## Security, in short

- Pages load only `http:`, `https:` and `about:blank`; Atmos's own schemes
  (`atmos-app:`, `atmos-ext:`, `atmos-resource:`), `file:`, `chrome:`,
  `devtools:` and the like never, not even in a frame. `javascript:` typed in
  the address bar is refused. Links to other programs (`mailto:`, `magnet:`…)
  ask first; a few that run programs on Windows (`ms-msdt:`, `search-ms:`…)
  and drive letters (`C:\…`) are refused outright.
- Pages are sandboxed and context-isolated, with web security on. Core's
  one script in them, in a world of its own the page can't reach, gives
  `window.chrome` the members Chrome's pages have (Google's sign-in checks
  for them) and asks Core for the ad blocker's styles and scriptlets for
  that page, which Core answers only for the page's own address: nothing
  in a page can reach Atmos, Node or an extension.
- A page opens a tab or a window only just after you click, tap or press
  a key in it (5 s, one each), as with Chrome's pop-up blocker; one it
  tries without shows "Pop-up blocked" with Open and Always allow (the
  site's pop-ups from then on; take it back in Settings). A pop-up asked for with a
  size (a sign-in window) opens as a small window of its own that keeps its
  opener, its site in its title, and can't go fullscreen; other new windows
  become tabs.
- Certificate errors show a warning with no way to continue. Mixed content
  stays blocked.
- **Automatic https** (Atmos 0.19.2, as Chrome's): a page asked for over
  plain http on a public site (a link, or a name typed without `https://`)
  is tried over https first. When that fails (no https, a bad certificate,
  no answer in 3 s) or the site sends it back to http, it loads over http
  and says so; the site is then left on http until Atmos restarts. Not for
  your own network (localhost, `.local`, addresses, names without a dot),
  ports of their own, or a form's POST.
- **Insecure downloads are stopped**: a secure page's download that comes
  over plain http (anyone on the way could swap the file), with **Download
  anyway**, as in Chrome. A new tab a secure page opened counts as that
  page's. A site that asks for a certificate from your computer (a
  work or ID card's) gets none.
- Camera, microphone, location, notifications and reading the clipboard are
  denied unless you allow the site when it asks, in the browser's own prompt.
  A frame embedded in a page asks as that page, and its notifications are
  refused. Answers are remembered per site; take them back in Settings.
  Everything else (USB, serial, HID, Bluetooth, screen capture…) is
  refused. The prompt (like the other buttons drawn over a page) takes no
  click for a moment after it appears, nor a click before the pointer has
  moved onto it, so a page can't slip it under a click you were making.
- Downloads get safe file names; Atmos opens only documents, pictures,
  music, videos and archives from its list ("Show in folder" for anything
  else), and on Linux opens them as Atmos Files does, by what the file is:
  a program or script named as a document isn't run. A page starts one download on its own, and one more each time you
  click in it; more are stopped, with "Download blocked" and a Download
  button. By default Atmos asks where to save each file.
- The user agent is Chrome's own, with no Electron or Atmos token, and
  pages see what Chrome's see: `window.chrome`, the client hints sent with
  a navigation, and no FedCM (which Electron can't show), so sites use a
  sign-in pop-up for "Sign in with Google".
- Ads and trackers are blocked by Core, in the main process, with uBlock
  Origin's own lists, EasyList and EasyPrivacy in Ghostery's engine:
  requests to ad and tracking servers, the ad slots left behind, and (with
  small page scripts, scriptlets) the harder cases. The scriptlets and the
  stand-ins it redirects to ship with Atmos; the lists only choose among
  them, and lists that aren't uBlock Origin's own can't use the ones that
  need trust, nor can a copy of uBlock Origin's own that didn't come from
  its GitHub. A page's own address is never blocked, only what it loads.
  The shield turns it off per site; Settings for all.
- A site's icon is fetched without your cookies, and Atmos checks it isn't
  on your own network (by its name, and by what the name resolves to)
  unless the page is there too.
- The address bar shows an address without a user name or password in
  front of the site (`https://bank.example@other.example/` shows as
  `https://other.example/`).
- A site's icon is decoded apart, in a sandboxed page of its own with no
  network, and drawn again by Core: nothing a site sends is decoded in the
  browser's own frames, which can do more than a page can.
- A page in fullscreen covers Atmos, so Atmos names its site with "Press
  Esc to exit" over it for a few seconds.
- A page that sets no background gets the browser's own (white, or dark
  for a dark page), not Atmos's wallpaper through it.

### Compared with Chrome or Brave

- **The same:** Chromium's renderer sandbox and a process per site.
- **Stricter:** no `file:` pages, links to other programs ask first, every
  permission is off until you allow a site, no client certificate is ever
  sent, no browser extensions, no saved passwords to steal, and only
  documents and media are opened from the downloads list. Like Brave (and
  unlike Chrome), ads and trackers are blocked from the start.
- **Like Chrome's, simpler:** pop-ups and repeated downloads need a click,
  as with Chrome's pop-up blocker and download limiter, but Atmos knows
  which page was clicked, not which frame in it, so after a click anywhere
  in a page any frame in it (an ad's too) can open one pop-up.
- **Weaker:** Chromium's security fixes arrive only with an Atmos release
  that brings a newer Electron, where Chrome and Brave get them within
  days. From Atmos 0.19, Atmos installs its releases by itself (Settings →
  Extensions, "Update Atmos automatically"), so the wait is the release,
  not you. There's no Safe Browsing (no warnings about phishing or malware
  sites or downloads), no updated lists of revoked certificates and no
  Certificate Transparency checks (Chrome gets those between releases),
  and no camera or microphone indicator in the browser (Windows shows its
  own).

For banking and the accounts that matter most, use Chrome, Edge or Brave.

## Shortcuts

In a page or in the browser's own controls (Atmos's single-key shortcuts
never fire while you type in a page):

| Keys | |
|---|---|
| Ctrl+L, F6 | Address bar |
| Ctrl+T / Ctrl+Shift+T | New tab / reopen the last closed tab |
| Ctrl+Shift+N | New private tab |
| Ctrl+W, Ctrl+F4 | Close the tab |
| Ctrl+Tab, Ctrl+PageDown / Ctrl+Shift+Tab, Ctrl+PageUp | Next / previous tab (in the strip's order; Atmos's switcher is Alt+\`, so Ctrl+Tab is only ever the browser's) |
| Ctrl+1…8, Ctrl+9 | That tab, the last tab |
| Ctrl+R, F5 / Ctrl+Shift+R, Shift+F5 | Reload / reload without the cache |
| Alt+← / Alt+→ | Back / forward |
| Ctrl+F | Find in page (Enter, Shift+Enter, Escape) |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in, out, back to 100% (kept per site) |
| Ctrl+D | Bookmark the page (or take the bookmark away) |
| Ctrl+H, Ctrl+J | History, downloads |
| Ctrl+P | Print |
| Escape | Out of a page's fullscreen |

In the address bar, Alt+Enter opens in a new tab and a leading `?` always
searches. The new tab lists them too ("Browser shortcuts", folded at its
foot), and Settings → Hotkeys with Atmos's own: both from Atmos's one table
(`core/js/core/keymap.mjs`, read here with the SDK's `atmos.shortcuts`), so
they can't differ.

## The new tab

Your bookmarks, then the sites you visit most, then what you visited last
(with "All history"), each a list of rows: a click opens it here,
Ctrl+click or the middle button in a tab behind, × or the right-click menu
takes it away. A private tab lists bookmarks only. Below the lists, two
folded cards: **Browser settings** (below; in two columns when there's
room; not in a private tab), headed by the search engine and whether ads
are blocked, and **Browser shortcuts**, the keys above. Each stays open or
folded as you left it.

## Commands

In Atmos's command bar (Alt+\, from any panel), answered by the engine
in the background frame (`src/commands.js`):

| Command | |
|---|---|
| `rev/new-tab [address or search]` | A new tab, going there as the address bar would (bookmarks and history listed as you type); its **private** option opens a private tab |
| `rev/tab <name>` | Go to one of your tabs, by title or address |
| `rev/close-tab [name]` | Close the current tab, or one by name (Ctrl+Shift+T brings it back; a private tab's row is marked, since once no private tab is open, closed ones can't come back) |
| `rev/browser-settings` | The browser's settings: a new tab (the one showing, if it is one) with them open. The ⋯ menu's **Settings** does the same |

`rev/new-tab` and `rev/tab` show the browser. Atmos Browser 1.1.0 needs
Atmos 0.20.0.

## Settings

On the new tab, in its Browser settings card (since Atmos Browser 1.4.0; before, Settings → Browser, and a section of Appearance before Atmos 0.19.1): the search engine; **Open links in
Atmos Browser** (on by default since Atmos 0.18: links that Atmos and its
extensions would send to your default browser open in a new tab here
instead); whether to ask
where to save each file; **blocking ads and trackers** (on by default), when
its lists were updated, and the sites where it's off; when tabs are put
away; site permissions to take back; clearing history, cookies and site
data, cached files, or site permissions, shields and zoom.

Only where they're drawn moved in 1.4.0: each is kept where it was, so
nothing was migrated or reset. The search engine and the tabs' choices are
in the browser's saved state (`settings`); links, downloads and blocking in
Core's `browser/options.json`; sites' permissions, shields and zoom in
Core's `browser/sites.json` (`scripts/e2e/browser-settings.cjs` checks it,
with settings an older Atmos left).

The shield in the address bar shows how many ads and trackers were blocked
on the page, which sites they came from, and turns blocking off (or on
again) for the site; the page reloads.

## Not in this version

- **Saved passwords and autofill.** Sites' own "remember me" works (cookies
  are kept). Later, moderate: Electron has no password manager; one would
  need a vault of its own (`safeStorage`, like Matrix Chat's) and careful
  form filling.
- **Chrome extensions.** Electron supports only part of the extensions API,
  and they would run with a page's reach; not planned.
- **Sync** between computers.
- **Protected video (DRM).** Electron ships no Widevine, so Netflix and
  similar services won't play.
- **Safe Browsing.** Electron has none: Atmos Browser does **not** warn
  about known phishing or malware sites. Downloads aren't scanned either
  (Windows Defender may still scan files as they are saved).
- **Reader mode.** Later, fairly cheap (Readability.js run in the page by
  Core, shown by the panel).
- **A PDF viewer.** PDFs download instead of opening (plugins are off).
- Developer tools for pages, spellcheck, bookmark folders, pinned tabs, tab
  groups, and keeping a tab's back/forward list across a restart or after
  it's put away.

## Known limits

- **Sites that sign you in with a certificate from your computer** (some
  work and government sites) don't work: Atmos sends none, where Chrome
  asks which to send. Use your system browser for those.
- **A tap on a touch screen** inside a frame embedded in a page (another
  site's: a "Sign in with Google" button is one) isn't seen by Atmos, so a
  pop-up it opens is blocked. Use the notice's Always allow, then tap
  again (Open opens the address in a tab, which can't finish a sign-in
  that answers its page). Taps on the page itself count. With "Open links
  in Atmos Browser" on, a link you tap in an extension opens in a tab
  behind, for the same reason.
- **A page's `alert()` and `confirm()`** are Electron's dialogs, over all
  of Atmos, and don't name the site (Chrome's say "example.com says").
  From a page's second one, a box stops it showing more.
- **"Leave site?"** is a native dialog that holds all of Atmos until you
  answer (Electron needs the answer at once). After you answer Cancel, the
  same page stays without asking again for half a minute.

- A site that **checks** a permission before asking sees "denied" while you
  haven't answered (Electron can only answer yes or no to a check), so it may
  say the permission is blocked instead of asking. Asking always shows the
  prompt. Answer once and it's remembered.
- Location in a page depends on the system: Electron has no Google location
  service, so it may be unavailable on some computers.
- Downloads are listed for the session; the files stay where they were
  saved.
- The ad blocker hides and scripts the page itself, not the frames inside
  it (their ads are mostly blocked as requests), and doesn't run uBlock
  Origin's procedural filters (`:has-text()` and the like). YouTube's ads
  are an arms race: the lists' fixes arrive every few days, their newer
  scriptlets only with an Atmos release.
- On a first start, pages load unblocked for the few seconds the lists take
  to download and build.

## Tests

- `tests/`: the address bar (address or search), the tab list and putting
  pages away, history and bookmarks and their storage, and the engine
  against the fake Atmos (tabs restored and loaded lazily, private tabs,
  prompts, links from Atmos). Run with the other extensions' tests:
  `npm run test:all`.
- Core's policy: `core/js/core/web-policy.test.cjs`, `web-settings.test.cjs`;
  the blocker: `web-adblock.test.cjs`, `web-page-preload.test.cjs`.
- End to end: `scripts/e2e/browser.cjs` (see `scripts/e2e/README.md`).
