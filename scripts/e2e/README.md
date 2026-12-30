# End-to-end checks

These launch the real Atmos (Electron) against this repo in a throwaway home
folder and drive it with Playwright. They are slower than the unit tests and
are run by hand after changes to plugin loading, trust, permissions or
frames.

Plugins have their own repositories, with the checks of what's theirs in
an `e2e/` folder (`ATMOS_REPO` says which Atmos they drive). A few checks
need real plugins too (`libraries`, `official-packages`,
`frames`, `security`, `boot-frames`, `shell-panels`, `command-bar`, `sdk`,
`first-run`). Those aren't in the public repository, as some of the plugins
aren't: where this names one that isn't here, that's why. `isolate.cjs` `extensionsRoot()` builds them a folder from the
repositories in `ATMOS_EXTENSIONS_DIR` (default `~/Atmos/atmos-extensions`), and they
exit 2 without any.

| Script | Checks |
|---|---|
| `libraries.cjs` | Currency imported into a sandboxed community frame as a library service, and the libraries still listed under Settings → Plugins → Services. |
| `plugin-manager.cjs` | Settings → Plugins with a local source (a signed index and packages of the Sample fixture): Install stages the package and the Atmos button's dot asks for a restart in the negative colour; after the restart it runs as Official; a 0.9.1 update shows (nothing downloaded until Update) and replaces it, the kept 0.9.0 kept through its first session and deleted at the next start; Remove asks, keeping data by default, and a reinstall finds its saved state; Remove with Delete clears it; a package changed on the source after signing is refused with the reason shown; an index naming a newer Atmos shows "Atmos X is available" with an Update button in Settings, and on the Atmos button's dot; a signed 0.9.4 whose background frame throws loads, Settings says it didn't start, and the next start runs the kept 0.9.1 (R4). |
| `display.cjs` | Settings → Desktop → Screen → Scale (Display's page until 28 Oct, Appearance's until 29 Oct; `display` opens Desktop) in the Atmos session on a Wayland display, against a stand-in for Hyprland (a socket where `hyprctl` looks, in this run's own runtime folder, answering `monitors` and `eval`; no compositor is started): the five scales, 175% marked ≈166.7% on 3840×2160 and the one in use chosen, nothing said; 150% sending `scale = 180/120` with the mouse's `sensitivity = 120/180 - 1` (one count a real pixel) and saving `scale 1.5` in `display.conf`; 175% sending `200/120`; a refusal said and nothing saved; Settings → Keyboard listing the session's own keys (Desktop) first; the taskbar's auto-hide (Hyprland told `reserved_area` 0 and saved, the bar sliding away and panels taking the full height, the bottom edge bringing it back, leaving letting it go, off again putting all back). And Settings → Desktop → Screen's cursor: your cursor themes and the system's listed with their sizes; one chosen with a size goes to Hyprland (`setcursor`), to the apps Atmos starts and into display.conf, nothing said; a theme that isn't there, a path, or a size not offered refused (gsettings against a memory backend, never your desktop's). Then a page chosen letting the search go (Desktop alone, its scales as they are), and Desktop's Centre the apps: the taskbar centred. |
| `shell-clipboard.cjs` | Clipboard history (Super+V) in the Atmos session against a stand-in Hyprland, the headless sway's own clipboard watched (wl-copy and wl-paste; stops, exit 2, where they don't work): text and a picture copied, listed newest first with the picture's thumbnail, a copy again at the top, a hostile text drawn as text; `clipboard` over a terminal: the flyout above the taskbar's right end with the keyboard, ↓ and Enter putting that item on the clipboard, the keyboard back to the terminal and Hyprland told Ctrl+Shift+V for it (Ctrl+V for a browser, a picture on the clipboard as PNG); a pin kept in `clipboard.json` (0600) alone and through Clear all; a copy while open drawn at once; Delete; `clipboard` again closing it; off saying so with Turn on. |
| `shell-snip.cjs` | The snipping tool's overlay in the Atmos session against a stand-in Hyprland, grim taking the headless sway for real: `snip-ready` (the pointer hidden by `hyprland.lua`) opens Atmos's "Atmos Snip" overlay over the whole screen with the keyboard, its frame the screen's own pixels, the pointer never hidden or waited for in Atmos and shown again (`atmosSnip.shown`); a drag saves exactly that area at the screen's pixels; a click a window's; Esc nothing; `snip-screen-ready` the whole screen with no wait; plain `snip` hides and waits as before.; then the picture just taken: a card in the corner in the same window, swiped or clicked open over the screen, gone before the next is taken. |
| `screenshot.cjs` | The snipping tool in the Atmos session (`ATMOS_SESSION=1`) on a Wayland display (headless sway will do), with a runtime folder of its own so its control pipe is never the real session's: the window fullscreen in the session (Atmos asks for it) and asking again when it's taken away; `rev/screenshot screen` taken by grim, saved as `~/Pictures/Screenshots/Screenshot YYYY-MM-DD HHMMSS.png` at the screen's own pixels and copied as PNG (`wl-paste` gives it back); the toast with its thumbnail; Open showing it whole in Atmos's viewer, Esc closing it; `snip-screen` on the pipe (Shift+Print) taking another; `launcher` (Super tapped alone) opening the launcher and a second closing it. Picking an area: `shell-snip.cjs`. |
| `lock-look.cjs` | The lock screen's look (`lock-look.cjs`, `system/lock/lock-look.js`) in the Atmos session (`ATMOS_SESSION=1`) on a Wayland display (headless sway will do): once Atmos is up, `lock/look.conf` in its folder (0600, the folder 0700) with Atmos Dark's colours, its font (one fontconfig has) and corners, naming `wallpaper.jpg`, a JPEG of the default wallpaper at the screen's own pixels (kept in the output folder to look at); `linux/programs/atmos-lock` (`ATMOS_LOCK_DRY`) makes hyprlock's variables of them; Atmos Light reaches it, the still kept; the wallpaper removed, the still goes and `look.conf` no longer names it. |
| `fonts.cjs` | Settings → Appearance → Font on Linux, with this computer's own fonts (`fc-list`), on a Wayland display (headless sway will do): System Default is fontconfig's sans-serif, named, and Atmos's text drawn in it (Chromium's report of the face used, not just the CSS); the list in groups, every installed family once and no Windows font that isn't installed, each in its own face, on screen; search by name in any case, nothing matching said, Esc closing only the list; the keyboard picking a monospace family (JetBrains Mono's Nerd Font when installed), drawn, saved, in place at once after a reload; back to System Default. Imported fonts: Noto Color Emoji (past 10 MB) refused, six copies of Noto Sans SignWriting (5.2 MB) imported and a seventh refused (30 MB together), all six there after a reload. |
| `apps.cjs` | Installed apps in Atmos's launcher, on a Wayland display, with a test app of the run's own (a .desktop file in its home whose program writes a marker): in the Atmos session against a stand-in Hyprland, its name lists it with its icon and Enter has Hyprland run `gtk-launch '<id>'` and nothing else; a bar a plugin opened with its name starts nothing. |
| `taskbar-slots.cjs` | The taskbar's slots (`taskbar-slots.cjs`, `taskbar-tray.js`), in the Atmos session against a stand-in Hyprland, with two sandboxed extensions: off till turned on in Settings, their markup shown as text; the clock replaced, and back when the replacement goes; a click opens the panel; dragged, and kept after a restart. |
| `now-playing.cjs` | Now Playing and Clock, which come with Atmos (`plugins/`), in the Atmos session against a stand-in Hyprland, with pretend players (`now-playing.py`: python3 with GObject introspection) on a session bus of its own, and then Atmos itself as a real one: the slot with its cover; a click pausing and playing that player alone. |
| `surfaces.cjs` | What each surface is drawn with as it's saved (`surfaces.js`), nothing bundled: a save from before 22 Dec 2026 (wires) read as it looked; the windows' opacity and the blur set on Appearance, there after a restart. |
| `settings-commands.cjs` | `rev/theme`, `rev/font`, `rev/scale` and `rev/wallpaper` typed into Atmos's launcher in the Atmos session, on a Wayland display, each checked by what it saves: the theme and font in `shell-state.json` (a bare `rev/theme` changing nothing); `display.conf`'s scale and Hyprland told (a stand-in in the run's own runtime folder); the picker, the file chosen remembered (`wallpaper-source.json`) and saved as the wallpaper, then `next` twice in natural order (sky 1, sky 2, sky 10); a bar a plugin opened with `rev/theme light` changing nothing on Enter; each in the launcher with what it does (`rev/restack` with the shell's windows), and Settings listing no commands. |
| `shell-state.cjs` | Atmos's own saved state in the main process (`shell-state.cjs`), on a Wayland display (headless sway will do): a change reaching `shell-state.json` in the install folder and nothing written to localStorage; a restart reading it back; a change followed at once by a reload, or by quitting, kept; the first start after the move taking localStorage's copy (and leaving it), the main process's copy winning after that; Atmos Browser still getting its web pages through the role-checked web host (an address typed loads in a tab of Atmos's window). Older state for a run is now planted with `isolate.cjs` `editSavedState`, with Atmos closed. |
| `background-host.cjs` | The hidden background window and the relay (`frame-relay.cjs`), in the Atmos session with the shell's windows, against a stand-in Hyprland: the window made on `background.html` and never shown; Core's ping answered each way through the main process; the background window speaking for no plugin and refused the desktop's channels (settings, apps, the window model, saved state) and the shell's messages; destroyed, another in a moment with the relay working; none with the shell's windows off. |
| `frame-sleep.cjs` | Idle plugin frames put to sleep: a hidden panel sleeps and comes back with its state; a boot frame only when it says `"sleeps"`; a busy one, and one playing sound, stay. |
| `shell-leave.cjs` | The Ctrl+Alt+Delete screen (`pages/leave.js`), in the Atmos session against a stand-in Hyprland, and never a real lock, restart or shutdown (`child_process.spawn` is a stand-in, checked first; only Lock is chosen): its window made at the first press, over the whole screen, the compositor told while it's open; Lock lit first; the arrows and Tab; Esc and a click beside them putting it away; Lock that fails said there, one that works putting it away. |
| `shell-intro.cjs` | The shutdown animation (`pages/intro.js`), in the Atmos session against a stand-in Hyprland, and never a real shutdown (`power.test.cjs` has what's around it, with stand-ins for the commands): nothing of it at a start; the wallpaper's average colour reaching the taskbar's window, none with no wallpaper; `rev/intro` previewing it, the taskbar's window over the whole screen with Hyprland's blur off, ending with the taskbar as it always is, its blur back and nothing left in the page; not twice at once; run for a shutdown, saying when it's on the splash and staying there until told to stop; its page stuck (no frames), the main process giving the screen back regardless. With no GPU here it's the plain fade: how it looks is for a real screen. |
| `old-profile.cjs` | The Atmos before this one (its source, `ATMOS_OLD`; how to get it is in the file) makes a profile: an official plugin, an official service that keeps keys, someone's plugin and service approved, one turned off, one waiting. Then this Atmos, the one before, and this one again on it: the same run, wait and stay off, reach each other, find what they kept and go on from it, nothing approved is asked again, and Atmos's own files have the names they had. |
| `shell-community.cjs` | Sandboxed plugins' panels as windows of their own (`_panelWindowSpecs`, `_refreshPanelWindows`, `communityWindowTitle`), and plugins added while Atmos runs, in the Atmos session against a stand-in Hyprland, Atmos's dialogs answered by the test, Atmos started twice with one profile. First: the Hello Frame fixture, a glass panel and one whose panel is called "Sable" (as Finance's window is) approved while Atmos runs, Hello Frame's panel getting a window at once (its first visit counted through Atmos); Settings' Add from a file staging a packed plugin. Again: Hello Frame's in its own window with Core's title bar, name and icon (no Community mark there), its frame presented as a window and as sandboxed as in the desktop window (no parent or `atmosCore`, Atmos's schemes and undeclared hosts blocked, undeclared and unshared plugins refused), its state (a visit from each start) and events through Atmos, the window speaking for it alone, mapped as an app on the taskbar, marked there ("· Community" in its label and tooltip, the ring on its icon); a glass panel's frame filling its window under the title bar; the "Sable" one in the desktop window; the file's plugin installed and waiting for approval, approved and given a window; a second start with `--dev-plugin` saying so where it was started, Atmos asking (naming the folder) and loading it with a window; a folder with an installed plugin's id refused and said, not asked; Develop from a folder loading one without asking; Hello Frame's approval removed, its window closed and not opening again. |
| `shell-keys.cjs` | Atmos's keys whichever window has the keyboard, in the Atmos session against a stand-in Hyprland: from inside Finance's own window (its frame has the keyboard), Alt+\\ opens the launcher, Ctrl+\` opens nothing (Settings has no key), Alt+\` held shows Alt+Tab's switcher and Alt up chooses what's lit, Esc closes a menu the panel opened, Ctrl+R (as the keyboard sends it) reloads its frame and only that; from the Terminal's window the same, Ctrl+R staying the shell's; Alt+\\ in the launcher's own window closes it. |
| `shell-super.cjs` | A Super tap and the launcher, the keys through `linux/hyprland.lua` itself (`hypr-keys.lua`, release binds as Hyprland 0.56 runs them), in the Atmos session against a stand-in Hyprland: a tap opens the bar and it stays open for typing; the keyboard lost as it opens (Hyprland settling, 8 October) is taken back, the session's log saying so; a second tap or Esc closes it; Super+Shift+S and Super+1 never open it; a click elsewhere later closes it. The pointer moved over another window while it's open: it stays open and takes typing, the keyboard following the mouse again once it closes. |
| `shell-settings.cjs` | Settings as an app's window (step 7b), in the Atmos session against a stand-in Hyprland: a window of its own ("Settings"), not over the desktop window, with Core's title bar, the glass, resizable down to 760×440; placed once mapped, on the taskbar with its icon and in Alt+Tab; opened again (rev/settings) the same window brought forward on the page asked for; its maximise and minimise through Hyprland; Windows and Bars at 100 there making Settings and the taskbar solid, and put back; Appearance there (29 Oct): the Theme (Mode, Accent, Font, Blur) and the wallpaper's on the left, Bars and Windows (Opacity, Tint; Windows its Corners) on the right, nothing listed of one thing's own (a Backdrop Shadow on the taskbar or an app is told to Hyprland and taken off again), no Display page; a plugin's settings in a window of its own from its card (Location's), never in Settings; Esc and the launcher leaving it open; closed, it quits and opens again; with the shell's windows off, over Atmos's one window. |
| `wallpaper-video.cjs` | Video wallpapers, in the Atmos session against a stand-in Hyprland (clips made in the page: a 1080p H.264 MP4 and a WebM, beside a PNG, a GIF and a fake .mp4): an MP4 chosen in Settings plays muted and looping from its own place (`atmos-wallpaper:`), nothing of it in Atmos's storage, Settings saying it's your video; its thumbnail a frame of it; paused under a fullscreen window, under a window over all of the work area and while the screen is locked (`screen-locked`; and playing again by itself once no locker runs), playing again after each, the session's log saying why; `rev/wallpaper next` to the WebM; still playing after a restart; a PNG and a GIF after it as before; the fake .mp4 refused. |
| `shell-snap.cjs` | Snapping (step 8), against `hypr-model.lua` (`linux/hyprland.lua` itself, now with the left button, the pointer, drags, keys and the stacking order; what it runs through `atmos-control` written to the run's control pipe; needs `lua`): Finance dragged by its title to the left edge: the compositor asked for the preview over the left half of the work area; let go, the left half; dragged off, its size back; to the top, maximised; Super+arrows; the pointer resting on maximise: the layouts flyout below the button without the keyboard, a zone clicked snaps Finance there, a zone that isn't one or a choice with no flyout refused, the pointer leaving puts it away; Super+D and back. |
| `shell-stacking.cjs` | What's on top takes the clicks, against a model of Hyprland 0.56's stacking (`hypr-model.lua`: `linux/hyprland.lua` itself and the Lua Atmos sends, run on windows kept as Hyprland's source keeps them; needs `lua`): Finance maximised from its title bar fills the work area, Atmos's maximise; the desktop window brought forward, then Finance from the taskbar, and with Alt+Tab: Finance on top and taking the click; put back, then the app's own request maximised Atmos's way; the taskbar set to hide itself, the maximised window follows, and back; rev/restack puts a stuck state right (what's on top is the window with the keyboard, taking the click). |
| `shell-canvas.cjs` | The desktop as a canvas from the desktop page's side (`desktop/canvas-pan.js`, `system/shell/canvas-main.cjs` `canvas:grab`), in the Atmos session on a Wayland display (headless sway will do), against a stand-in Hyprland that records what it's sent, with the plugins as you have them: the middle of the screen is the bare desktop; the left button pressed there asks for the grab (`hyprland.lua` `atmosCanvas.grab`) on the request socket, the pointer a closed hand while it's held; the wheel there zooms out (down) or back in (up) a notch (`atmosCanvas.zoom`); the right button, or a press on something of the page's, asks nothing; Edge light's styles offered, one chosen and kept, anything else refused. What Hyprland does with it is `linux/tests/hyprland-canvas.test.cjs`'s. |
| `amoled-tint.cjs` | AMOLED Black, tinted (11 Nov), on a Wayland display (headless sway will do): on AMOLED, Settings → Appearance's Tint sliders and Accent there to change, its opacity and font colour Atmos's; untinted, black where it was; the Bars at 40 % of the accent: the menus and what the title bars are told solid black with the accent in it, Settings still black until the Windows have a tint (then a quarter of it); an accent picked on AMOLED makes AMOLED Black (mine), the tint following it. |
| `process-backend.cjs` | A bundled probe's `main.cjs` in a process of its own (`"backend": "process"`, `plugin-process.cjs`): run outside Atmos's main process, with Atmos's folder for its data; a call from its panel's frame names the frame; safeStorage through the main process (sealed and opened, or said to be unavailable); while it holds its own thread Atmos's main process still answers; its process ended, the next call fails at once, saying so, and Atmos carries on. |
| `shell-bar.cjs` | The launcher as a window of its own (`launcher/bar.js`, `command-bar.js` mode `window`), in the Atmos session against a stand-in Hyprland: made once and kept below the screen; Super over another app places it with its field in the taskbar's row and gives it the keyboard, Atmos's window left alone; nothing typed, the bar bends: the apps alone up the screen's edge, one taskbar wide, the first next to the typing and the only one saying its name, ↑ going up it, Hyprland told not to blur the window's rectangle; it moves (the rail rising, the icons one by one, the name sliding out, ↑ gliding the band, what no longer matches shrinking away and the rail with it), the window one size throughout and Hyprland told nothing as you type, a flash the taskbar's row alone; the taskbar whole under it, its line open under the rail, or all of a list (`rev/` alone); the words where the mark was; typed there, the desktop's logic lists and Enter runs (`rev/theme light`), the keyboard back to the app; Esc clears then closes; `rev/settings` closes it without bringing Atmos's desktop window over the apps (Settings' own window comes forward); the keyboard gone elsewhere takes nothing back; text Atmos sets is taken only over what it was set for; keys from a plugin's field go before keys typed in the bar since; a flash shows without the keyboard, then goes; `rev/output` lists the outputs, the one playing last, Enter again swaps and says so; `rev/volume 40` sets it and takes the mute off; `rev/volume` lists Mute first (stand-ins for the sound's handlers: the real one is never touched). |
| `shell-fallback.cjs` | The shell's windows failing never takes Atmos with them, in the Atmos session against a stand-in Hyprland: a run with them marked while they're on; a shell window's page crashing restarts Atmos (exit 75) with it noted for the login; the next start has no shell windows, the taskbar in Atmos's window and a notice saying why; a mark left by an Atmos that ended (as Hyprland's crash did) makes the next start give way too; a new login has them again; a signal (logging out) leaves no mark. An update since login (Hyprland running rules from before it, or their file changed since): Atmos keeps to its window, its taskbar there taking clicks, and says "log out to finish updating"; Update for a newer Atmos typing the installer's line in the Terminal (a stand-in shell); the rules as installed: the shell's windows. |
| `shell-switcher.cjs` | Alt+Tab and Task View (`switcher.cjs`, `pages/switcher.js`), in the Atmos session against a stand-in Hyprland, driven through Atmos's control channel as hyprland.lua drives it: the window made once and kept below the screen; Alt+Tab shown in the middle without the keyboard, this workspace's windows and the minimised ones most recent first with Atmos as its panels, the one before lit, Tab on and Shift+Tab back, Alt up choosing a window, a panel or a minimised one, Alt+Esc letting go; Task View shown with the keyboard, every window with another workspace's marked, Esc and the key again giving the keyboard back, a tile clicked coming to the front, Alt+Tab taking over; and by the keyboard alone, through `linux/hyprland.lua` itself run by Lua (`hypr-keys.lua`, a stand-in for Hyprland's keys whose release binds never run, as on Hyprland on 8 October; needs `lua`): Alt+Tab, Tab, Alt up switching; the arrows and Enter; Esc; Task View's arrows, Enter and Esc; those keys the apps' again once closed; |
| `shell-taskbar.cjs` | The shell's taskbar as a window of its own (`shell-host.cjs`, `pages/taskbar.js`), in the Atmos session on a Wayland display, against a stand-in Hyprland (`clients`, `monitors` at 3840×2160 ×1.25, `eval` recorded): it opens as its own window and the desktop page keeps no taskbar; Hyprland told the desktop window over the whole screen and the taskbar pinned, at 0,1674 3072×54 (every window floats in Atmos's compositor), then nothing more once it is; the desktop's panels on it, a click bringing the desktop window forward; the desktop window never fullscreen of itself and no footer of its own; other apps in the order they opened with their icon, a hostile title as text; an app's two windows one entry, listed on a click, one chosen there focused; clicks focus, minimise the focused one, put back a minimised one; off the screen under a fullscreen window; auto-hide's edge and reveal; the theme followed; the shell refused the desktop's channels, and only the desktop's topics, in shape, reach it; `setShellWindows(false)` (what Settings' switch did until 29 Oct) saving `shell-windows 0` for the next start. The other session e2e run with `pageTaskbar` (the page's own taskbar); your order and pinned apps (`taskbar-apps.cjs`): an app's icon dragged past another's middle goes there, the other sliding aside, no click made, kept in `taskbar.json`, a press moving a few pixels still a click; Pin to taskbar in its menu (named from its desktop file), kept with the desktop file Atmos found, a program with none (and a window by itself, an app not open, a key not one) refused; closed, its entry in its place without the running mark, a click starting it by its desktop file (gtk-launch), its window's entry once it opens, in the same place; after a restart, pinned and in its place; Unpin from taskbar, gone from both. |
| `windows.cjs` | The window model (`windows.cjs`, `hypr-events.cjs`) in the Atmos session, on a Wayland display, against a stand-in for Hyprland in the run's own runtime folder (`hyprctl clients -j` answered from a list the run controls; events written to its own event socket): the page's list Hyprland's (Atmos's window by process, the rest native, most recent first); focus and titles following events at once and the page told; a window opening read again (a burst of events one read), one closing gone; lines that don't parse changing nothing; a title meant to break out kept as cleaned text; the event socket going and coming back, the list caught up; nothing sent to Hyprland but reads. |
| `taskbar.cjs` | The Atmos session's desktop, on a Wayland display, with the bundled extensions: no window header (no `#titlebar`, nothing with `-webkit-app-region: drag`, the top strip the panel's, Atmos Browser's `--br-top` 0); the taskbar (54 px along the bottom, the Atmos button on its left, panels above it, the tray in its order); the launcher in it from the Atmos button and Alt+\\ (the list above, the button kept, Esc back); the panels (first-opened order kept while switching, Alt+\` listing the open ones most recent first, right- and middle-click closing, the previous one back, the last one staying, one opened again going last); the tray (the clock alone: Settings, Plugins and the sound are in the launcher, and what they'd say is a dot on the Atmos button; the clock in the corner, a click on it opening nothing); `rev/logout` quitting with 0. |
| `terminal.cjs` | The Terminal panel (Linux), with no plugins so Atmos opens on it: a login shell in the home folder answering what's typed, `TERM=xterm-256color`, what tells Atmos it's in its session (`ATMOS_SESSION`) left out; Ctrl+R the shell's history search, not a reload of Atmos; Alt+\` (the switcher) and Alt+\\ (the launcher) still Atmos's from the terminal, Ctrl+\` nothing (Settings has no key), the shell never getting them; Ctrl+Shift+V pasting the clipboard, Ctrl+Shift+C copying a word double-clicked; Ctrl+Shift+T a second tab and shell, `exit` closing it, Ctrl+Shift+W the last (the empty state, no shell left), Enter a new one; Ctrl+W the shell's (a word deleted, the tab kept), Ctrl+Tab, Ctrl+Shift+Tab and Alt+2 round the tabs, Ctrl+Shift+PageDown moving one, Ctrl+= and Ctrl+0 the text's size; `rev/terminal new`; a reload ending the page's shells; links, the browser and file manager stood in for: a click opening a web address without the full stop after it, wrapped over rows too, Ctrl+click at once, a double click, a drag, a click clearing a selection, a right click and a click in a program that takes the mouse opening nothing, a link a program made (OSC 8) going where it says and showing it on hover, `javascript:`, `smb:` and another machine's `file://` followed nowhere, a path that's there (absolute, `~/`, relative, with a line number) shown, one that isn't no link. Runs on a Wayland display too (headless sway: `WLR_BACKENDS=headless`, with `XDG_SESSION_TYPE=wayland`). |
| `files-pick.cjs` | Atmos Files as the file chooser, in the Atmos session against a stand-in Hyprland, in a home of its own, asked as the portal helper asks on Atmos's picker socket (`$XDG_RUNTIME_DIR/atmos/picker.sock`, 0600): open with a filter (which app asks said, by its app id; an answer without the request's nonce refused, and the same app's second request meanwhile; the filter's files and every folder shown, a folder gone into and back, the file's URI and the filter given back, the window gone), several files with Ctrl, a folder, save (the name ready with the keyboard; a name already there asked about), save-files; asked to start in your home, the folder last chosen from instead; Cancel, Esc and hanging up; what isn't a request refused with no window. Each picker's first 400 ms, which take no keys or clicks, are waited out before it's used. And "Show in folder" from elsewhere in Atmos (`shell.showItemInFolder`): Files there, the file chosen. Needs the shell's display, as `files.cjs`. Atmos's log is written beside its screenshots. |
| `files.cjs` | Atmos Files (Phase 0, 0b–0e) in the Atmos session against a stand-in Hyprland, in a home of its own: places, views, rename, Trash and undo, copy and paste; Ctrl+Shift+C copying the chosen file's path, or with nothing chosen the folder's; opening never runs anything; the viewer by token; songs played in Atmos's player; thumbnails made in the sandbox, only for what's on screen (counted from what was on screen in the run: any window size), every sandbox process gone after; drag and drop, the folder handler; search (a tree of 6,000+ files; Esc mid-search held at the worker's test gate, `ATMOS_TEST_SEARCH_GATE`, so no big tree is needed); Show in folder; maximise held (borderless), Ctrl (fullscreen); opened again, in the folder it was last in (home if that's gone). Needs the shell's display (below: 3840×2160 at 125%, Atmos's windows floating) and stops at once otherwise (exit 2). Its home is removed when it ends (it holds ~110,000 inodes of thumbnails and trees; `ATMOS_E2E_KEEP_HOME=1` keeps it). |
| `files-programs.cjs` | Atmos Files' programs (an AppImage, a jar) shown with their own icon, name and version, read in the sandbox and never run (`files-programs.cjs` in core), in a home of its own (`isolate.cjs`); `ATMOS_E2E_PROGRAMS=<folder>` adds yours, hard-linked |
| `files-view.cjs` | Atmos Files' one view in the Atmos session against a stand-in Hyprland, in a home of its own (ffmpeg): its title-bar tabs, rows and small thumbnails, search by size, folder sizes, songs played in their row, the preview panel, a drive's clean-up. Any Wayland display (a 1920×1200 headless sway was used). |
| `session.cjs` | Atmos in the Atmos session on Linux (`ATMOS_SESSION=1`, as `linux/programs/atmos-run` starts it): Restart to apply exits with 75 (the session starts Atmos again) and starts nothing itself; quitting exits with 0 (the session ends); outside the session Atmos says it's a desktop and doesn't start. |
| `state-retry.cjs` | A developer-folder probe's `atmos.state` set while its file can't be written (a directory where its temporary file goes), then Atmos quits once it can: the value is on disk after the quit (R43). |
| `frame-caller.cjs` | A probe bundled for the run (`--extensions-root`), so its `main.cjs` runs: its handler sees which frame called (`event.callerFrame`, R17), and hears that frame go when the panel reloads; the new document is another frame. |
| `source-fetch.cjs` | Not through Atmos: Electron runs it as its main process. Downloads from sources (`source-fetch.cjs`) against local https and http servers: an https file and an https-to-https redirect; redirects to http, `file:` and a custom scheme refused, and endless ones; Atmos's own schemes never reached (a plain `net.fetch` would); a declared or real size past the limit; an error status; a 2 MB download written whole with progress, and refused past its signed size; a server that stalls mid-body, and one that never answers; an abort; a file that can't be written. |
| `contract.cjs` | The SDK contract (`scripts/plugins/sdk-contract/contract.js`) in the panels of two developer folders, one declaring the system services and notifications and one declaring nothing, compared with `scripts/plugins/sdk-contract/expected.json` and with the fake Atmos running the same script. |
| `community-sources.cjs` | A sandboxed plugin from a GitHub repository (releases served from a folder with `--github-releases`), packed by the SDK's `pack.cjs` and signed: added as a source by its github.com address (card: the repository, Community, 1 package); Available with a Community badge; Install says you'll review it after the restart; after it, Waiting for your approval, and the card says Signed, its key and where it's from; Approve runs it; 1.1.0 signed with another key says it asks for approval again, and after Update and a restart the review says the key changed. |
| `approval-revoke.cjs` | A community probe (panel, background frame ticking a counter and playing a looping tone) approved and loaded without a restart; Remove approval in Settings stops it at once: no frames, its panel says it stopped, its files refused, the counter frozen, its tone silent (R37), no "Restart to apply"; Approve again says it starts at the next start; after a restart it runs. |
| `plugin-links.cjs` | Links from a sandboxed plugin (the A5 fix), with the question and the system browser stubbed: `window.open` with no click asks ("Link Probe wants to open example.com", Don't open by default) and opens nothing; a real click on a link in its frame (X input, `xinput.py`) opens without asking; Open opens; blocking refuses later links without asking; the frame's own `target=_blank` form opens nothing (no `allow-popups`). |
| `approval.cjs` | Two sandboxed plugins copied in by hand (Skyloom reads the location and shares a snapshot with every plugin; Sky Reader needs it): the Atmos button's dot and Settings → Plugins say they wait for approval, Review opens Skyloom's card with what it shares and the location warning; Sky Reader approved alone waits for a restart, and approving Skyloom loads both at once; Sky Reader gets Skyloom's snapshot but not the location; both load after a restart. |
| `keys.cjs` | Atmos's shortcuts (`keymap.mjs`, `shortcuts.js`, the SDK, `window-keys.js`) with real X input (`xinput.py`, needs python3-xlib) and a community probe whose field calls `preventDefault()` on every key: from inside the probe's field Alt+\\ still works and the probe never sees them, while Tab, Ctrl+Tab and Ctrl+Shift+V stay its own; Esc closes a menu over Settings, then Settings; Settings → Keyboard lists Atmos's shortcuts, no app's, and no commands; Ctrl+R in the probe reloads only its frame, which still hands Atmos its keys after. |
| `theme.cjs` | With the wallpaper removed, the theme's workspace colour behind everything (light with Atmos Light, near-black with Dark, black with AMOLED), and the window's own background too; Chromium's light or dark (`nativeTheme.themeSource`, pages' `prefers-color-scheme`) following the theme. Settings → Appearance → Theme's colours (Font colour, Positive, Negative; no Colours card since 29 Oct, no Background to pick): Atmos Dark's; a Positive picked making Atmos Dark (mine), everything taking it, its Background Atmos Dark's still, saved as that theme's; Atmos Light its own; AMOLED black, its Font colour not to be changed (its Positive yours); Dark itself as it was, (mine)'s back with it; the Tint wired to the menus at half, half of it there. No see-through window (0.24): Settings → Appearance → Wallpaper without See-through, Transparent Window or Opacity, nothing for them on the page's bridge, `mode: 'transparent'` and an opacity taken and ignored (an unknown mode refused), and a wallpaper as 0.23 saved it migrated at a reload (removed stays removed; an image chosen after a Remove shows; state from before the removed flag; saved again as version 3). Launched with `colorScheme: 'no-override'` (Playwright otherwise emulates light). |
| `system-services.cjs` | From a developer folder: a wallpaper the plugin sets, shown in Settings → Appearance as its own and restored there; a settings page with an `html, body { height: 100% }` reset sized to its content (growing and shrinking); a settings page whose content is all out of the flow warning in its console; `/__atmos/ui.css` giving a settings row Atmos's own padding, sizes and switch. |

## Running

On Linux.

After `npm install` (the scripts use its Electron):

```sh
npm install --no-save playwright-core
node scripts/e2e/plugin-manager.cjs # screenshots in .tmp/e2e/extension-manager
node_modules/.bin/electron scripts/e2e/source-fetch.cjs --no-sandbox # JSON on stdout (not through Atmos)
node scripts/e2e/libraries.cjs   # screenshot in .tmp/e2e/libraries
node scripts/e2e/session.cjs      # report.json in .tmp/e2e/session
node scripts/e2e/state-retry.cjs  # result.json in .tmp/e2e/state-retry
node scripts/e2e/frame-caller.cjs # result.json in .tmp/e2e/frame-caller
node scripts/e2e/contract.cjs     # reports in .tmp/e2e/contract
node scripts/e2e/approval.cjs     # screenshots in .tmp/e2e/approval
node scripts/e2e/plugin-links.cjs # needs an X display and python3-xlib (below)
node scripts/e2e/community-sources.cjs # screenshots in .tmp/e2e/community-sources
node scripts/e2e/system-services.cjs # screenshots in .tmp/e2e/system-services
```

`keys.cjs` and `plugin-links.cjs` need an X display (they send real
clicks and keys through XTest, as the OS would: `xinput.py`), so they keep
the `DISPLAY` they're run with (`isolate.cjs` `keepDisplay`; every other
check gets none): `xvfb-run -a`'s, or a headless sway's own Xwayland
(`DISPLAY` from inside that sway), never the session you're in: its `:0`
is your screen, and XTest there is your keyboard. With a `DISPLAY` kept,
`isolatedEnv` takes out `WAYLAND_DISPLAY`, `XDG_SESSION_TYPE` and
`ELECTRON_OZONE_PLATFORM_HINT`, or Electron would use Wayland over it.
They need python3-xlib (`pip install python-xlib`).

They start Atmos with `--no-sandbox`, which on its own refuses every web
page (`core/system/chromium/chromium-sandbox.cjs`: without Chromium's sandbox a
page isn't safe). `isolatedEnv` sets `ATMOS_ALLOW_NO_SANDBOX=1`, so pages
load, for these tests only: Atmos from source honours it, a packaged one
never does.

They use the Electron from `devDependencies`; set `ELECTRON_PATH` to use
another. They find the Atmos window with `atmosWindow()` (`isolate.cjs`),
not Playwright's `firstWindow()`: Atmos opens hidden pages of its own at
startup (moving and cleaning up storage), which Playwright lists as windows
too; picking one of those was what made a run fail now and then with "page
closed" during boot. Those two take `xvfb-run -a -s "-screen 0 1280x1024x24"`: say the screen, as
its default depends on where it's installed (640×480 on Arch, smaller than the window these
draw) and under a 1920×1080 one `keys.cjs` loses six of its switcher
checks. It's no use for the rest, which get no `DISPLAY` (see below). Run them one at a time:
under load (two at once, or the unit tests alongside) a timing check now
and then misses.

**Which display.** The single-window e2e (everything not named `shell-*`)
run on a display at 100%: headless sway with a plain config (`output
HEADLESS-1 resolution 1600x1000`, `for_window [app_id="atmos"] fullscreen
enable`). Under Playwright at any other scale, Atmos's page is put at a pixel
ratio of 1 while a plugin's frame (a process of its own) isn't, and mouse
input never reaches the frame. The `shell-*` e2e run at 3840×2160
×1.25, as the Atmos session does. So does `files.cjs`, which checks it
(`isolate.cjs` `requireScreen`: 3072×1728 points at 125%) and that Atmos's
windows float (Files opens at the size Atmos gives it, 1100×700), and
stops otherwise: a headless sway with

```
output HEADLESS-1 resolution 3840x2160 scale 1.25
for_window [app_id="atmos"] floating enable
```

(`WLR_BACKENDS=headless`, its own short `XDG_RUNTIME_DIR`, e.g. under
`/tmp`, or its socket's path is too long; `WAYLAND_DISPLAY` set to that
socket's absolute path). At 1600×1000, or tiled or full screen, a run
differs from the one measured: other numbers of items on screen, and
slower keys in a window filling 4K. `keys.cjs` and `plugin-links.cjs`
need an X display (Xvfb) and python-xlib, as above; they can't run on a
Wayland one.

**Nothing of your session.** `isolatedEnv` hands Atmos no Hyprland instance,
X display or sway socket, no session bus (notifications, media players, the
keyring and dconf stay yours) and gsettings writing to memory. A test that
wants a Hyprland gives its stand-in's (`HYPRLAND_INSTANCE_SIGNATURE=E2E` in a
runtime folder of its own).

It doesn't keep a window off your screen. Every check but the two above keeps
the `WAYLAND_DISPLAY` and `XDG_RUNTIME_DIR` it's run with, because that's how it
reaches a headless sway: run from inside your session, as the commands above
stand, it opens on your desktop and takes the keyboard. Run them on a headless
sway with a runtime folder of its own, and the two under that `xvfb-run` (inside
one too is safest: its runtime folder is then private as well).

The output is a JSON report, not pass/fail. What to expect:

- `libraries.cjs`:
  - `probe.symbol` is `"€"` and `probe.toGbp` is `10`;
  - every entry in `servicesPage` is `true`;
  - `errors` is empty (Electron's development CSP warning and Finance's
    missing VPS are filtered out).
- `contract.cjs`: every list under `all` and `none` is empty (the runtime,
  the fake and `expected.json` agree), and `errors` is empty. When Atmos
  changes what a call gives on purpose, update `expected.json` from
  `.tmp/e2e/contract/*-runtime.json`, and `npm run test:sdk` shows where the
  fake must follow.
- `approval.cjs`:
  - `before` is both `pending/off`; `dotBefore` is `state: "attention"`,
    "Extensions: 2 plugins need your approval";
  - `managerWaiting` lists Skyloom and Sky Reader with Review, and
    `reviewOpened` is `{ highlighted: true, page: "Extensions" }`;
  - `skyloomPrompt` has "Know your location, as set in Atmos", "Shares with
    other plugins", "Any plugin can call snapshot(): The sky's colours
    now, without your location" and the warning, which is `skyloomCaution`;
  - `readerAlone` says "Approved. Restart Atmos to apply." and
    `afterReaderAlone` is still both `pending/off`;
  - `afterSkyloom` is both `approved/active`, `panels` has `skyloom` and
    `sky-reader`, `bootFrame` is `true`;
  - `skyloomCard` and `readerCard` say "Approved. It’s running now.";
    `readerDetails` has "Skyloom: snapshot (The sky's colours now, without
    your location), sky events";
  - `icons.skyloom` is `true` (Sky Reader has no icon: `false`);
    `dotAfter.state` is `null`;
  - `readerPanel` is `{ snapshot: { palette: […] }, location:
    "AtmosPermissionError" }`;
  - `afterRestart` is both `approved/active`, and every `errors*` is empty.
- `system-services.cjs`:
  - `wallpaperSet.canRestore` is `true`; `wallpaperRow` is "Set by Sky
    Probe" with the Restore button, titled "Put back the Atmos default";
    `afterRestore` is `{ kind: "default", status: "The Atmos default",
    restoreShown: false }` and `canRestoreAfter` is `false`;
  - `settingsHeight` is over 100; `uiCss` matches `atmosRow` (padding
    `5px 14px`, label `11.52px`) with `rowDisplay: "grid"`, a `34px`
    switch with `switchAppearance: "none"`;
  - `settingsTall` is 200 more than `settingsStart` (its box 240 px, not 40) and `settingsShrunk`
    back at `settingsStart`; `ghostWarning` is the SDK's "This settings page measures 0 px tall"
    line; `errors` is empty.
- `plugin-manager.cjs`:
  - `1-available` lists Sample under Available; `1-pending` under
    Waiting for a restart; `1-dot` has `state: "attention"` and "Restart to
    apply changes";
  - `2-after` is `first-party/verified/active installed 0.9.0`, `2-state` `"kept"`;
  - `3-update` lists `0.9.0 → 0.9.1`, `3-downloadedBeforeUpdate` is empty,
    `3-after` is `… 0.9.1`, `3-previousKept` is `false`;
  - `4-defaultChoice` is `"keep"`, `4-afterRemove` is `null`, `4-stateKept` is `"kept"`;
  - `5-stateAfterDelete` is `null`;
  - `6-error` says the package is too large (it grew after signing, and downloads stop at the index's size), `6-pending` is `0`;
  - `7-atmosRow` is "Atmos 99.0.0 is available You have <the repo's version>. …", `7-download` is `true`, and `7-dot` (the Atmos button's dot) says "Atmos 99.0.0 is available";
  - `1-errors` and `errors` are empty.

## Fixtures

- `fixtures/plugins/hello-frame`: a third-party plugin with a panel and a
  settings page. The panel probes the sandbox (see `panel.js`).
- `fixtures/services/hello-service`: a third-party service whose `boot.js`
  exposes `greet()`.
- `fixtures/official/plugins/sample`: an official-style plugin (a panel, a
  background frame that imports a second file, and saved state) that
  `official-packages.cjs` and `plugin-manager.cjs` sign and install.
- `fixtures-sdk/sdk-probe`: the developer folder `sdk.cjs` loads; its panel
  probes `atmos.fetch()`, `atmos.location` and `atmos.lifecycle`.

For a working example to start from, use the plugin template
(`npm run new:extension`), which `sdk.cjs` also runs.
