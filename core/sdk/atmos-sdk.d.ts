/**
 * Types for the Atmos SDK (`import atmos from 'atmos-sdk'`).
 *
 * The SDK is what a framed plugin uses to talk to Atmos; Atmos serves it
 * to every frame. These typings let an editor check and complete calls; point
 * `atmos-sdk` at this file (a new plugin's jsconfig.json already does).
 *
 * Stability: everything here is stable in SDK 1.x unless marked
 * `@experimental` (may change in a minor version) or `@firstParty` (official
 * plugins only: Atmos refuses it to sandboxed ones).
 *
 * MIT licence, like the SDK itself.
 */

/** The SDK's version, semver. A later 1.x only adds. */
export declare const SDK_VERSION: string;

/** Resolves once the frame is connected to Atmos. Entry files already run after it. */
export declare const ready: Promise<unknown>;

// ── Identity ────────────────────────────────────────────────────────────────

export type ExtensionKind = 'plugin' | 'service';
/** "full" is outside the sandbox, by what it declares; "sandboxed" is everything else. */
export type ExtensionAccess = 'system' | 'full' | 'sandboxed';
/** Another plugin, as `invokes`, `call` and `listen` name it: "plugin:<id>" ("service:<id>" before SDK 1.30, and still). */
export type ExtensionRef = `plugin:${string}` | `service:${string}`;

export interface ExtensionInfo {
  readonly id: string;
  readonly kind: ExtensionKind;
  readonly access: ExtensionAccess;
  /** Its plugin.json "version", or null. */
  readonly version: string | null;
  /**
   * (New, unreleased.) True when this is a developer folder the user let
   * stand in for the plugin (Settings → Plugins): unsigned,
   * running as it, with its storage and state. Absent in SDK 1.12.2 and older.
   */
  readonly standIn?: boolean;
}

/** Which plugin this frame belongs to. */
export declare const plugin: ExtensionInfo;
/** `plugin`, as it was called before SDK 1.30. */
export declare const extension: ExtensionInfo;

// ── Surfaces ────────────────────────────────────────────────────────────────

/** 'popup' (SDK 1.27): the page a taskbar slot opens. */
export type SurfaceType = 'panel' | 'settings' | 'boot' | 'popup';

export interface GlassRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  /** "panel": the panel's blur and opacity; "shell": the shell's. */
  material?: 'panel' | 'shell';
  /** Corner radius in px, at most 40. */
  radius?: number;
}

export interface Surface {
  readonly type: SurfaceType;
  /** The panel's id. */
  readonly id: string;
  /** Where a panel is shown. A layout change recreates the frame, so this never changes. */
  readonly presentation: 'full' | 'tile' | 'window' | null;
  /** The panel declared "glass": true. */
  readonly glass: boolean;
  /** Whether Atmos's window header lies over the top of a full panel or a top tile (the space to leave there); false in the Atmos session on Linux, which has none. */
  readonly titlebar: boolean;
  /** Panels with "glass": true: where Atmos draws the frosted glass under the frame, in frame pixels. [] clears it. */
  setGlass(regions: GlassRegion[]): Promise<void>;
  /**
   * The same, kept up to date: every element marked data-atmos-glass="panel|shell"
   * (optionally data-atmos-glass-inset="top right bottom left") becomes a
   * region, followed through a transition (a bar sliding away). Returns a
   * function that stops.
   */
  trackGlass(): () => void;
  /** @firstParty A panel with "titleBar": true, its window's title bar: the room Atmos's window buttons take at its top right. Null for any other. */
  readonly windowControls?: { readonly width: number; readonly height: number } | null;
  /** SDK 1.30: a taskbar slot's popup opened while the screen is recorded: leave out what you'd keep out of it. */
  readonly captured?: boolean;
  /** @firstParty The same panel: where its top row is empty, in frame pixels. Dragging there moves the window, a double-click maximises it. [] clears it. */
  setDragRegions(regions: { x: number; y: number; width: number; height: number }[]): Promise<void>;
  /** SDK 1.28: a panel in a window of its own closes it, as its close button does. Refused where the panel has none. */
  closeWindow(): Promise<void>;
  /**
   * SDK 1.29: hidden for 3 idle minutes, a panel is closed to save memory and starts again when it's shown, its
   * atmos.state kept. While any reason is set (unsaved input, a long task) it stays; playing sound keeps it too.
   */
  setBusy(reason: string, busy?: boolean): Promise<void>;
  /** @firstParty Boot frames: a key declared on the boot contribution ("keys") was pressed. */
  onKey(fn: (event: { code: string }) => void): Unsubscribe;
}

/** This frame's surface. */
export declare const surface: Surface;

/** Removes a listener or subscription. */
export type Unsubscribe = () => void;

// ── State and events ────────────────────────────────────────────────────────

/** A JSON value: what atmos.state keeps. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
/** The saved state: an object of JSON values (typed loosely; pass your own type to get<T>()). */
export type StateObject = { [key: string]: any };

export interface StateApi {
  /** The plugin's saved state ({} at first). */
  get<T extends StateObject = StateObject>(): Promise<T>;
  /** Replace it (at most 1 MB of JSON). */
  set(value: StateObject): Promise<void>;
  /** Merge top-level keys in one step, so two frames' updates to different keys don't undo each other. */
  update(patch: StateObject): Promise<void>;
  /** Another frame of this plugin changed it. */
  onChange<T extends StateObject = StateObject>(fn: (state: T) => void): Unsubscribe;
}

/** Persisted JSON state shared by the plugin's frames, in a file of its own. */
export declare const state: StateApi;

export interface EventsApi {
  /** One of this plugin's own events (no "<id>:" prefix). */
  emit(name: string, payload?: unknown): Promise<void>;
  /** Its own events by name, or "<id>:<name>" for another plugin's that it shares ("exports.events"). */
  on(name: string, fn: (payload: any) => void): Unsubscribe;
}

export declare const events: EventsApi;

// ── Appearance ──────────────────────────────────────────────────────────────

export interface Appearance {
  theme: string | null;
  colorScheme: 'dark' | 'light' | string;
  /** --ink-rgb, --surface-rgb, --app-font-family, --color-positive, …: already applied to the frame. */
  vars: Record<string, string>;
  /** A font the user imported in Appearance (registered in the frame automatically). */
  font: { id: string; family: string } | null;
}

export interface AppearanceApi {
  get(): Promise<Appearance>;
  onChange(fn: (appearance: Partial<Appearance>) => void): Unsubscribe;
}

/** Theme. Frames are themed automatically; this is for drawing (canvas, charts). */
export declare const appearance: AppearanceApi;

// ── Menus ───────────────────────────────────────────────────────────────────

interface MenuItemBase {
  id?: string;
  label?: string;
  /** SVG markup; Atmos keeps only plain shapes. */
  icon?: string;
}
export interface MenuRow extends MenuItemBase {
  type?: undefined;
  run?: () => void;
  /** Shows a tick. */
  checked?: boolean;
  /** Ask for a press and hold before running. */
  hold?: boolean;
  tone?: 'danger';
}
export interface MenuToggle extends MenuItemBase { type: 'toggle'; checked: boolean; run?: (value: boolean) => void; closeOnChange?: boolean }
export interface MenuRange extends MenuItemBase { type: 'range'; min: number; max: number; step?: number; value: number; suffix?: string; zeroLabel?: string; run?: (value: number) => void; closeOnChange?: boolean }
export interface MenuNumber extends MenuItemBase { type: 'number'; min: number; max: number; step?: number; value: number; suffix?: string; run?: (value: number) => void; closeOnChange?: boolean }
export interface MenuText extends MenuItemBase { type: 'text'; value: string; placeholder?: string; maxLength?: number; run?: (value: string) => void }
export interface MenuSelect extends MenuItemBase { type: 'select'; value: string; options: { value: string; label: string }[]; run?: (value: string) => void; closeOnChange?: boolean }
export interface MenuColors extends MenuItemBase { type: 'colors'; values: string[]; run?: (value: string) => void; closeOnChange?: boolean }
export interface MenuButtons extends MenuItemBase { type: 'buttons'; buttons: { id?: string; label: string; icon?: string; title?: string; run?: () => void }[] }
export interface MenuDecoration extends MenuItemBase { type: 'separator' | 'heading' | 'meta' }
export type MenuItem = MenuRow | MenuToggle | MenuRange | MenuNumber | MenuText | MenuSelect | MenuColors | MenuButtons | MenuDecoration;

export interface ContextMenuApi {
  /**
   * An Atmos menu at frame coordinates (at most 50 rows). Resolves with the
   * chosen row's id, the last { id, value } a control changed, or null.
   */
  open(x: number, y: number, items: MenuItem[]): Promise<string | { id: string; value: unknown } | null>;
  /** Close the menu this frame has open. */
  close(): Promise<void>;
}

/** Background frames can't open menus. */
export declare const contextMenu: ContextMenuApi;

// ── Small things ────────────────────────────────────────────────────────────

/**
 * The clipboard, only just after you used this frame (1.11): within 5 s of a
 * click or key in it (the frame writes it itself, as Chromium allows the
 * frame with the keyboard), or of a choice in its own Atmos menu
 * (contextMenu.open, setMenu: Atmos writes it). Otherwise, and always from a
 * background frame, it rejects with a NotAllowedError and nothing is written.
 */
export interface ClipboardApi {
  writeText(text: string): Promise<void>;
  /** A PNG Blob, optionally with plain text beside it. */
  writeImage(png: Blob, text?: string): Promise<void>;
}
export declare const clipboard: ClipboardApi;

export interface PanelApi {
  /** Switch Atmos to this plugin's panel. */
  show(): Promise<void>;
}
export declare const panel: PanelApi;

/** What a slot on the taskbar shows: plain text, one line each. */
export interface TaskbarSlot {
  /** At most 32 characters. */
  text?: string | number;
  /** A smaller line under it, at most 32. */
  sub?: string | number;
  /** Its tooltip, at most 200. */
  title?: string;
  /** SDK 1.27: a small picture right of the text, square: a png, jpeg or webp data: URL of at most 96 KB. */
  image?: string | null;
  /** SDK 1.27: drawn fainter: there, but resting (a paused song). */
  dim?: boolean;
  /** SDK 1.30: `sub` in the theme's colour for a gain or a loss. */
  tone?: 'up' | 'down' | null;
  /**
   * SDK 1.30: what it shows instead in screenshots and while the screen is recorded, by Atmos's own tools (null:
   * nothing). Your popup is closed for them; opened while recording, `atmos.surface.captured` is true in it.
   */
  whenCaptured?: Omit<TaskbarSlot, 'whenCaptured'> | null;
}
export interface TaskbarApi {
  /** What your slot shows ("contributes.taskbar"), or null for nothing. The taskbar takes it at most four times a second. */
  set(shows: TaskbarSlot | null): Promise<void>;
  /** SDK 1.27: a click on it, with "click": true in "contributes.taskbar" (it then opens nothing). Listen in boot.js. */
  onClick(fn: () => void): Unsubscribe;
  /** SDK 1.30: a right click on it, always yours. Listen in boot.js. */
  onRightClick(fn: () => void): Unsubscribe;
}
/** SDK 1.26 */
export declare const taskbar: TaskbarApi;

// ── Other plugins ────────────────────────────────────────────────────────

/** A plugin with full access's main-process IPC handler: its own, or one another shares ("exports.ipc"). Needs "invokes". */
export declare function invoke<T = unknown>(target: ExtensionRef, channel: string, ...args: unknown[]): Promise<T>;
/** Events a main.cjs sends with context.send(). Needs "invokes" for another plugin's. */
export declare function listen(target: ExtensionRef, channel: string, fn: (...args: any[]) => void): Unsubscribe;
/** A method a plugin exposes from its boot frame (waits up to 15 s for it to start). */
export declare function call<T = unknown>(target: ExtensionRef, method: string, ...args: unknown[]): Promise<T>;
/** From boot.js: offer methods to call(). Arguments and results must be structured-cloneable. */
export declare function expose(methods: Record<string, (...args: any[]) => unknown>): Promise<void>;
/** The URL of a library service's module, to import(). Needs "invokes": ["service:<id>"]. */
export declare function library(target: `service:${string}`, file: string): Promise<string>;

// ── The system services ─────────────────────────────────────────────────────

export interface WallpaperSummary {
  /**
   * @deprecated SDK 1.7: always `'wallpaper'`. Atmos has no see-through
   * window any more; `'transparent'` (See-through) is never reported. No
   * wallpaper is `thumbnail: null`.
   */
  mode: string;
  /** @deprecated SDK 1.7: always 100 (it was the wallpaper's opacity in See-through). */
  opacity: number;
  /** A small JPEG data URL of the current image, or null. */
  thumbnail: string | null;
  /** SDK 1.1: this plugin set the image showing, and restore() would put back the one before. */
  canRestore: boolean;
}
export interface WallpaperApi {
  /** Make an image Atmos's wallpaper. Atmos keeps the one it replaces, and Settings says whose it is. */
  set(file: Blob): Promise<void>;
  /** SDK 1.1: put back the wallpaper this plugin's image replaced. False when the image showing isn't this plugin's. */
  restore(): Promise<boolean>;
  get(): Promise<WallpaperSummary | null>;
  onChange(fn: (wallpaper: WallpaperSummary | null) => void): Unsubscribe;
}
/** Needs "invokes": ["service:wallpaper"]. */
export declare const wallpaper: WallpaperApi;

export interface Location {
  lat: number;
  lon: number;
  /** A place name, when Atmos has one. */
  label: string | null;
  /** "auto": detected; "manual": picked by the user. */
  mode: 'auto' | 'manual';
}
export interface LocationApi {
  /** The location set in Atmos, or null when none is (or the Location service isn't installed). */
  get(): Promise<Location | null>;
  onChange(fn: (location: Location | null) => void): Unsubscribe;
  /** @firstParty SDK 1.4, the Location service only: where you are, for readers (null: not set). */
  publish(location: Location | null): Promise<void>;
  /** @firstParty SDK 1.4, the Location service only: the location Atmos kept before 0.21, or null. It stays until forgetEarlier(). */
  takeEarlier(): Promise<Location | null>;
  /** @firstParty SDK 1.4, the Location service only: it has saved what takeEarlier() gave, so Atmos's copy goes. */
  forgetEarlier(): Promise<void>;
  /** @firstParty SDK 1.4, the Location service only: after a click on its Detect button, its frame may use the browser's location for a moment. */
  allowDetect(): Promise<boolean>;
}
/**
 * The user's location as set in Atmos (Settings → Appearance → Location),
 * read-only. Needs "invokes": ["service:location"], and the Location
 * service (official, Atmos 0.21): declare it as a dependency so it comes
 * with your plugin.
 */
export declare const location: LocationApi;

/**
 * SDK 1.31: values another plugin keeps and shares. That plugin lists names of its own atmos.state in its plugin.json,
 * "exports": { "config": { "teams": "all" } }. Atmos has them, so nothing of that plugin need be running: a plugin that
 * is only a settings page can share what you set there. Needs "invokes": ["plugin:<id>"].
 */
export interface ConfigApi {
  /** What it shares with yours, by name; null when it isn't installed, or is off. */
  get(plugin: string): Promise<Record<string, any> | null>;
  /** The same, whenever one of them changes. */
  onChange(plugin: string, fn: (config: Record<string, any> | null) => void): Unsubscribe;
}
export declare const config: ConfigApi;

/**
 * fetch(), made by Atmos for the frame: for APIs that send no CORS headers.
 * Same arguments and result as fetch(). Only https://, only hosts in
 * "permissions.network", never a private or local address; no cookies;
 * 30 s, 5 MB up and 10 MB down per request, six at a time.
 * Rejects with a TypeError for network failures, an AtmosPermissionError
 * for an undeclared host, and an AbortError when its signal aborts.
 */
export declare function fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;

export interface LifecycleApi {
  /** Aborts as the frame goes: pass it to fetch(), addEventListener, your own work. */
  readonly signal: AbortSignal;
  /** Run fn as the frame goes (last added runs first). Returns a function that cancels it. */
  onCleanup(fn: () => void): () => void;
  /** addEventListener, removed as the frame goes. Returns a function that removes it now. */
  listen<K extends keyof WindowEventMap>(target: Window, type: K, fn: (event: WindowEventMap[K]) => void, options?: AddEventListenerOptions | boolean): () => void;
  listen(target: EventTarget, type: string, fn: (event: Event) => void, options?: AddEventListenerOptions | boolean): () => void;
  setTimeout(fn: (...args: any[]) => void, delay?: number, ...args: any[]): ReturnType<typeof setTimeout>;
  setInterval(fn: (...args: any[]) => void, delay?: number, ...args: any[]): ReturnType<typeof setInterval>;
}
/** The frame's lifetime: Atmos removes a frame when its panel is switched away, its widget hidden, its layout changed. */
export declare const lifecycle: LifecycleApi;

/** SDK 1.3: what a command is given when it's run or asked what to list. */
export interface CommandInput {
  /** What was typed after the command's name (rev/go general → "general"). */
  args: string;
  /** The suggestion chosen (its `value`), or null. Only when running. */
  value?: string | null;
  /** The options' values, as the user left them. */
  options: Record<string, string | boolean>;
  /**
   * Only when running, and only when the user asked (Atmos 0.20.1): true for
   * Shift+Enter, "and go there" (Atmos shows your panel once you're done);
   * false for Alt+Enter, "stay here" (atmos.panel.show() does nothing while
   * this runs: do what you'd show for later, or where it's visible).
   */
  go?: boolean;
}
/** What running a command can come back with. Nothing: the bar closes. */
export interface CommandResult {
  /** A line saying what happened: shown where the bar was, or in it with `keep`. */
  done?: string;
  /** Keep the bar open (with `done` as its status). */
  keep?: boolean;
  /** Put this in the bar instead (and preset these options), for a next step. */
  fill?: string;
  options?: Record<string, string | boolean>;
}
/**
 * A row the launcher lists for a command declaring "suggests": true. Plain
 * text; Atmos draws it. `value` comes back to run() when the row is chosen;
 * `complete` is what Tab puts after the command's name (rev/go General),
 * and without it Tab moves on to the next row.
 */
export type CommandRow =
  | { title: string; sub?: string; action?: string; value?: string | number; complete?: string; danger?: boolean }
  | { heading: string }
  | { note: string };
/** An option shown above the rows (Atmos draws it, as chips). */
export interface CommandOption {
  id: string;
  type: 'select' | 'toggle' | 'text';
  label?: string;
  value: string | boolean;
  /** select: its choices; style 'chips' shows them as a row of chips, else a dropdown. */
  options?: Array<{ value: string; label: string }>;
  style?: 'chips' | 'dropdown';
  /** text: shown before and after the field ("#" … ":example.org"). */
  prefix?: string;
  suffix?: string;
  placeholder?: string;
}
/**
 * SDK 1.3: rev/ commands in Atmos's launcher (Alt+\). Declare each in
 * plugin.json "contributes.commands": [{ name, args?, about?, takesArgs?, suggests?, aliases? }].
 */
export interface CommandsApi {
  /** Run `name` when it's chosen; with `suggest`, list choices as it's typed. Returns a function that stops handling it. */
  handle(
    name: string,
    run: (input: CommandInput) => CommandResult | void | Promise<CommandResult | void>,
    options?: { suggest?: (input: CommandInput) => CommandRow[] | { rows: CommandRow[]; options?: CommandOption[] } | Promise<CommandRow[] | { rows: CommandRow[]; options?: CommandOption[] }> },
  ): () => void;
  /** Panels: the bar at the bottom of the panel, which the launcher opens over (ui.css .atmos-bar). One per frame: another replaces it. Returns stop(). */
  bar(element: Element): () => void;
  /**
   * A text field of yours that also takes commands (a message bar): rev/ typed
   * into it opens the launcher with what's typed; keys typed before the bar
   * has the keyboard follow it, and Enter in that moment does nothing here.
   * Put rev/… in it yourself and dispatch an input event to hand that over.
   * `options` presets your command's option values. Returns stop().
   */
  field(input: HTMLInputElement | HTMLTextAreaElement, options?: { options?: Record<string, string | boolean> }): () => void;
  /**
   * Open the launcher with text (rev/go general). Only while this frame has
   * focus and the user just did something. While a command name you typed is
   * in the bar, no other plugin's row is chosen for the user.
   */
  open(text?: string, options?: Record<string, string | boolean>): Promise<void>;
  /** Ask Atmos to list this plugin's suggestions again. */
  refresh(): void;
}
/** SDK 1.3 */
export declare const commands: CommandsApi;

/** A shortcut as Settings → Keyboard & Mouse lists it (SDK 1.8). */
export interface ShortcutRow {
  id: string;
  label: string;
  /** As shown: 'Ctrl+L, F6'. */
  display: string;
  /** Each way to press it, as key names: [['Ctrl', 'L'], ['F6']]. */
  keys: string[][];
}
export interface ShortcutSection {
  /** 'atmos' (anywhere in Atmos) or 'browser' (in Atmos Browser). */
  group: string;
  title: string;
  rows: ShortcutRow[];
}
/** SDK 1.8: Atmos's shortcuts, to show. Read only; copies. */
export interface ShortcutsApi {
  /** Every group, or the one named ([] for none). */
  list(group?: string): ShortcutSection[];
}
/** SDK 1.8 */
export declare const shortcuts: ShortcutsApi;

/** SDK 1.10: files the user saves from your plugin. */
export interface FilesApi {
  /**
   * SDK 1.10: a file the user names in Atmos's save dialog, which opens only
   * right after a click or a key in this frame (else a NotAllowedError; any
   * plugin, nothing to declare; never from a background frame). Null if
   * they cancel. Without `data`: `write` it once, within ten minutes
   * (choose where a song goes, then render it). With `data`: written at
   * once. `name` is the name they gave it; where it went isn't told.
   */
  save(options?: { name?: string; type?: string }): Promise<SaveTarget | null>;
  save(options: { name?: string; type?: string; data: FileData }): Promise<{ readonly name: string } | null>;
  /**
   * SDK 1.20: a file the user picks in the system's open dialog, which opens
   * only right after a click or a key in this frame (as save). Null if they
   * cancel. 100 MB at most; where it was isn't told. `types`: MIME types,
   * "image/*" for any picture.
   */
  open(options?: { types?: string[] }): Promise<{ readonly name: string; readonly type: string; readonly bytes: Uint8Array } | null>;
}
/** A folder the user gave this plugin (SDK 1.20). */
export interface GivenFolder { readonly path: string; readonly name: string }
/** A file in one (SDK 1.20). */
export interface FolderFile { readonly path: string; readonly size: number; readonly modified: number }
/**
 * SDK 1.20: folders the user chooses for this plugin, which declares
 * "folders": "read" or "write" in plugin.json "permissions". Nothing else
 * on the computer, and nothing hidden in them (names starting with "."), is
 * reachable; links leading outside aren't followed.
 */
export interface FoldersApi {
  /** The system's folder dialog, right after a click or key in this frame. Kept until forget(). Null if cancelled. */
  pick(): Promise<GivenFolder | null>;
  list(): Promise<GivenFolder[]>;
  forget(path: string): Promise<boolean>;
  /** Every file under a folder it was given (or a folder inside one), sorted; `extensions` like ["mp3", "flac"]. */
  walk(path: string, options?: { extensions?: string[] }): Promise<FolderFile[]>;
  /** A file's bytes, or `length` of them from `offset` (negative: from its end). */
  read(path: string, options?: { offset?: number; length?: number }): Promise<Uint8Array>;
  /** As read, with the whole file's size. */
  readWithSize(path: string, options?: { offset?: number; length?: number }): Promise<{ readonly bytes: Uint8Array; readonly size: number }>;
  stat(path: string): Promise<{ readonly size: number; readonly modified: number }>;
  /** "write" only: a file written whole (new, or replacing one), 1 GB at most. */
  write(path: string, data: FileData): Promise<{ readonly size: number }>;
  /** The file shown in Atmos Files. */
  reveal(path: string): Promise<boolean>;
}
/** SDK 1.20 */
export declare const folders: FoldersApi;
/** What files.save writes: text, bytes or a Blob. */
export type FileData = Blob | ArrayBuffer | ArrayBufferView | string;
/** A file chosen in the save dialog (SDK 1.10), to write once. */
export interface SaveTarget {
  readonly name: string;
  write(data: FileData): Promise<{ readonly name: string }>;
}
/** SDK 1.10 */
export declare const files: FilesApi;

/** Something playing on the computer (SDK 1.27). */
export interface NowPlayingPlayer {
  /** For control() and open(); lasts while the player does. */
  readonly id: string;
  /** What's playing it: "Spotify", "Firefox", "Music". */
  readonly app: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  /** A small picture as a data: URL, or null. */
  readonly cover: string | null;
  readonly playing: boolean;
  /** Seconds, as it was `at`. */
  readonly position: number;
  /** Seconds; 0 when it has no length (a stream). */
  readonly duration: number;
  readonly rate: number;
  /** Date.now() when `position` was read. */
  readonly at: number;
  /** What control() can do now. */
  readonly can: ReadonlyArray<'toggle' | 'next' | 'previous' | 'seek'>;
}
/** SDK 1.27 ("nowPlaying": true): what's playing in any app that shares it, and its controls. */
export interface NowPlayingApi {
  /** The one playing first. */
  players(): Promise<NowPlayingPlayer[]>;
  /** fn(players) now, and as they change. */
  onChange(fn: (players: NowPlayingPlayer[]) => void): Unsubscribe;
  control(id: string, action: 'toggle' | 'next' | 'previous'): Promise<boolean>;
  control(id: string, action: 'seek', seconds: number): Promise<boolean>;
  /** Its app's window, brought forward. */
  open(id: string): Promise<boolean>;
}
export declare const nowPlaying: NowPlayingApi;

/** A MIDI keyboard or controller (SDK 1.10). */
export interface MidiInput {
  id: string;
  name: string;
  manufacturer: string;
  state: 'connected' | 'disconnected';
}
/** A message a MIDI device sent (SDK 1.10): a channel message, [status, data1, data2?]. */
export interface MidiMessage {
  readonly data: readonly number[];
  /** The device's name. */
  readonly input: string;
  /** When it arrived (ms, as performance.now()). */
  readonly at: number;
}
/**
 * SDK 1.10: what MIDI keyboards and controllers play. Declare "midi" in
 * "permissions.browser". Channel messages only (notes, pressure, controls,
 * program changes, pitch bend), input only, never system-exclusive. Atmos
 * opens MIDI; a frame has no Web MIDI of its own.
 */
export interface MidiApi {
  onMessage(fn: (message: MidiMessage) => void): Unsubscribe;
  /** [] where the system has no MIDI. */
  inputs(): Promise<MidiInput[]>;
  onInputsChange(fn: (inputs: MidiInput[]) => void): Unsubscribe;
}
/** SDK 1.10 */
export declare const midi: MidiApi;

/** @experimental Shown on the taskbar: the title, your plugin's name and icon; the body once it's clicked. Needs "notifications" in "permissions.browser". */
export interface NotificationsApi {
  /** Resolves true once shown, false where the system has none. */
  show(options: { title: string; body?: string; tag?: string; silent?: boolean }): Promise<boolean>;
  /** The user clicked one of this plugin's notifications (Atmos comes to the front first). */
  onClick(fn: (event: { tag: string }) => void): Unsubscribe;
}
/** @experimental */
export declare const notifications: NotificationsApi;

// ── Full access ─────────────────────────────────────────────────────────────

/** @firstParty One-off reads of what a plugin with full access kept in the Atmos page before it moved into frames. */
export interface LegacyApi {
  readIndexedDB(name: string): Promise<{ version: number; stores: Record<string, [unknown, unknown][]> } | null>;
  readState(namespace: string): Promise<unknown>;
  readLocalStorage(keys: string | string[]): Promise<Record<string, string | null>>;
  deleteIndexedDB(): Promise<string[]>;
}
/** @firstParty */
export declare const legacy: LegacyApi;

/** @firstParty The window of this plugin's own boot frame, once it has started. */
export declare function background(options?: { timeout?: number }): Promise<Window>;

/** @firstParty SDK 1.2: what Atmos knows of a tab's page. */
export interface WebTabState {
  tabId?: string;
  private?: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  audible?: boolean;
  muted?: boolean;
  zoom?: number;
  secure?: boolean;
  /** Ads and trackers blocked on the page so far. */
  blocked?: number;
  /** The site's shield: 'on' (blocking), 'off' (the site's ads allowed), 'disabled' (blocking off), 'none' (not a web page). */
  shield?: 'on' | 'off' | 'disabled' | 'none';
}
/** @firstParty SDK 1.2: the ad and tracker blocker. */
export interface WebAdblockStatus {
  enabled: boolean;
  state: 'off' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** When the engine was last built from the lists (ms), or null. */
  updatedAt: number | null;
  rules: number;
  /** Everything it has blocked, in all. */
  total: number;
  lists: { id: string; title: string; changedAt: number | null; checkedAt: number | null }[];
}
/** @firstParty SDK 1.2: a rectangle in the frame's own pixels. */
export interface WebRect { x: number; y: number; width: number; height: number }
/** @firstParty SDK 1.2: a download, as Atmos reports it. */
export interface WebDownload {
  id: string;
  url: string;
  name: string;
  path: string | null;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  paused: boolean;
  received: number;
  total: number;
  started: number;
  private: boolean;
  /** True only for documents, media and archives: Atmos shows anything else in its folder. */
  openable: boolean;
}
/**
 * @firstParty SDK 1.2: what pages do. `type` is one of 'opened', 'closed',
 * 'state', 'navigated', 'progress', 'favicon', 'open-tab', 'open-link'
 * (`background`: no click in Atmos just before, so not to the front),
 * 'context-menu', 'command', 'find', 'load-failed', 'refused', 'fullscreen',
 * 'crashed', 'memory' (`bytes`: the page's process is past 2 GB, and
 * again at each 2 GB more), 'permission-request' (`origin`: the page's site, whichever
 * frame asked), 'permission-settled', 'external-request' (`site`: the
 * asking page's), 'popup-blocked' and 'download-blocked' (a page tried
 * without a click, or, with `insecure`, a secure page's download over plain
 * http; `url` to open or fetch it, when there is one), 'https-fallback'
 * (`url`, `site`: tried over https first, the page loads over http;
 * `redirected` when the site itself sent it back; Atmos 0.19.2),
 * 'download', 'download-removed', 'private-ended', 'adblock' (the blocker's
 * status changed; `untrusted` names uBlock Origin's lists in use from a
 * copy without their trust), 'media' (SDK 1.4: `media` is what plays in
 * the page, a WebMedia, or null when nothing does any more).
 */
export interface WebEvent {
  type: string;
  tabId?: string | null;
  [key: string]: unknown;
}
/**
 * @firstParty SDK 1.4: what plays in a page, from its Media Session and
 * media elements (the page's own words, checked and bounded by Atmos).
 * `artwork` is a JPEG data URL Atmos drew from the page's image, or null.
 */
export interface WebMedia {
  title: string | null;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  playing: boolean;
  /** Seconds. */
  position: number | null;
  duration: number | null;
  /** What web.media() can ask of it. */
  actions: ('toggle' | 'next' | 'previous' | 'seek')[];
}
/**
 * @firstParty SDK 1.2: web pages, for a plugin with full access declaring
 * "web": true in its permissions (Atmos Browser). Core shows each open tab's
 * page in the plugin's panel, in the browser's own session and under
 * Core's policy; a tab id is the plugin's own name for a tab.
 */
export interface WebApi {
  open(tabId: string, options?: { url?: string; private?: boolean }): Promise<WebTabState>;
  /**
   * The tab's page goes, its beforeunload, pagehide and unload first. With
   * `sleep` (putting a background tab away), only if the page lets go: one
   * that objects to being left (unsaved changes) stays, without a dialog,
   * and this resolves false.
   */
  close(tabId: string, options?: { sleep?: boolean }): Promise<boolean>;
  show(tabId: string | null): Promise<boolean>;
  list(): Promise<WebTabState[]>;
  navigate(tabId: string, url: string): Promise<'loading' | 'external'>;
  back(tabId: string): Promise<void>;
  forward(tabId: string): Promise<void>;
  reload(tabId: string, options?: { hard?: boolean }): Promise<void>;
  stop(tabId: string): Promise<void>;
  zoom(tabId: string, direction: 'in' | 'out' | 'reset'): Promise<number>;
  find(tabId: string, text: string, options?: { forward?: boolean; findNext?: boolean }): Promise<number | null>;
  stopFind(tabId: string): Promise<void>;
  print(tabId: string): Promise<boolean>;
  mute(tabId: string, muted: boolean): Promise<boolean>;
  edit(tabId: string, action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'delete' | 'selectAll'): Promise<void>;
  download(tabId: string, url: string): Promise<void>;
  /** The image at x, y in the page (a context-menu event's point), onto the clipboard. */
  copyImage(tabId: string, x: number, y: number): Promise<void>;
  /** The image at `url` as Atmos's wallpaper (Core fetches and checks it). */
  wallpaper(tabId: string, url: string): Promise<true>;
  focus(tabId: string): Promise<void>;
  state(tabId: string): Promise<WebTabState>;
  /** SDK 1.4: what plays in the page, as its 'media' events say it takes. `value`: seconds, for 'seek'. */
  media(tabId: string, action: 'toggle' | 'next' | 'previous' | 'seek', value?: number | null): Promise<void>;
  /** The site's shield for the tab's page: true blocks its ads and trackers, false allows them (kept per site). */
  shield(tabId: string, on: boolean): Promise<'on' | 'off' | 'disabled' | 'none'>;
  /** What was blocked on the tab's page: the count, and by site. */
  blocked(tabId: string): Promise<{ count: number; hosts: { host: string; count: number }[] }>;
  /** The panel: where the page goes (null: nowhere). `over`: what the frame draws over the page. */
  setSurface(rect: (WebRect & { over?: WebRect[] }) | null): Promise<void>;
  onEvent(fn: (event: WebEvent) => void): Unsubscribe;
  readonly downloads: {
    list(): Promise<WebDownload[]>;
    open(id: string): Promise<boolean>;
    show(id: string): Promise<boolean>;
    cancel(id: string): Promise<boolean>;
    pause(id: string): Promise<boolean>;
    resume(id: string): Promise<boolean>;
    remove(id: string): Promise<boolean>;
  };
  readonly permissions: {
    respond(requestId: string, answer: { allow: boolean; remember?: boolean }): Promise<boolean>;
    /** Each site's remembered answers; `name` is a prompted permission, 'ads' (its shield down) or 'popups' (pop-ups without a click). */
    list(): Promise<{ origin: string; name: string; value: 'allow' | 'block' }[]>;
    /** Remember or forget one; 'ads' and 'popups' are only ever 'allow' ('block' forgets them). */
    set(origin: string, name: string, value: 'allow' | 'block' | null): Promise<{ origin: string; name: string; value: 'allow' | 'block' }[]>;
  };
  readonly external: { respond(requestId: string, allow: boolean): Promise<boolean> };
  readonly adblock: {
    status(): Promise<WebAdblockStatus>;
    /** Check every list now (and build again if one changed). */
    update(): Promise<WebAdblockStatus>;
  };
  options(): Promise<{ openLinks: boolean; askWhereToSave: boolean; blockAds: boolean }>;
  setOptions(patch: { openLinks?: boolean; askWhereToSave?: boolean; blockAds?: boolean }): Promise<{ openLinks: boolean; askWhereToSave: boolean; blockAds: boolean }>;
  clearData(what: { cookies?: boolean; cache?: boolean; siteSettings?: boolean }): Promise<boolean>;
}
/** @firstParty SDK 1.2 */
export declare const web: WebApi;

// ── The default export ──────────────────────────────────────────────────────

export interface Atmos {
  readonly SDK_VERSION: typeof SDK_VERSION;
  readonly ready: typeof ready;
  /** SDK 1.30 */
  readonly plugin: ExtensionInfo;
  readonly extension: ExtensionInfo;
  readonly surface: Surface;
  readonly state: StateApi;
  readonly events: EventsApi;
  readonly appearance: AppearanceApi;
  readonly contextMenu: ContextMenuApi;
  readonly clipboard: ClipboardApi;
  readonly panel: PanelApi;
  /** SDK 1.26 */
  readonly taskbar: TaskbarApi;
  readonly invoke: typeof invoke;
  readonly listen: typeof listen;
  readonly call: typeof call;
  readonly expose: typeof expose;
  readonly library: typeof library;
  readonly wallpaper: WallpaperApi;
  readonly fetch: typeof fetch;
  readonly location: LocationApi;
  /** SDK 1.31 */
  readonly config: ConfigApi;
  readonly lifecycle: LifecycleApi;
  /** SDK 1.3 */
  readonly commands: CommandsApi;
  /** SDK 1.8 */
  readonly shortcuts: ShortcutsApi;
  /** SDK 1.9 (save: 1.10) */
  readonly files: FilesApi;
  readonly folders: FoldersApi;
  /** SDK 1.22 */
  /** SDK 1.27 */
  readonly nowPlaying: NowPlayingApi;
  /** SDK 1.10 */
  readonly midi: MidiApi;
  /** SDK 1.13 */
  /** @experimental */
  readonly notifications: NotificationsApi;
  /** @firstParty */
  /** @firstParty */
  readonly legacy: LegacyApi;
  /** @firstParty */
  readonly background: typeof background;
  /** @firstParty SDK 1.2 */
  readonly web: WebApi;
}

declare const atmos: Atmos;
export default atmos;
