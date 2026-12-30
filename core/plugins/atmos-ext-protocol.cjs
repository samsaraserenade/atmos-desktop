'use strict';
/**
 * atmos-ext://: what plugin frames load. Each plugin's files from its
 * own origin (frames.frameHost), Core's SDK files to origins that have an
 * plugin, a frame's document and each of its files with that plugin's
 * Content-Security-Policy and Connection-Allowlist, a library service's modules to the frames that declared it, and
 * Core's storage page only to the origin being cleared now. Moved out
 * of main.js so it can be unit-tested (atmos-ext-protocol.test.cjs); main.js
 * registers `handle` with protocol.handle and gives it what it reads:
 *
 *   framedEntries()                   active plugins that run in frames
 *   trustOf(entry)                    its trust record ({ permissions }), or null
 *   libraryService, libraryOriginsFor,
 *   originMayUseLibrary               from createFrameAccess (below)
 *   storageClearing()                 the host whose storage is being deleted now, or null (storage-page.cjs)
 *   sdkDir, storageClearScript        where Core's SDK files and that page's script are
 */
const fs = require('fs');
const path = require('path');
const frames = require('./plugin-frames.cjs');
const { resolveContainedPath } = require('../system/chromium/path-security.cjs');
const { MIME_BY_EXT, mimeFor, readServableFile } = require('../system/chromium/protocol-files.cjs');

// ui.css: Atmos's Settings rows and controls, for frames that opt in (SDK 1.1).
// tab-drag.js: tabs dragged along a strip as Atmos's own are (Atmos 2.0.14).
// no-webrtc.js: the guard at the top of the documents of a plugin that
// doesn't declare "webrtc" (plugin-frames.cjs, guardDocument).
const SDK_FILES = Object.freeze({
  '/__atmos/sdk.js': 'atmos-sdk.js', '/__atmos/frame.js': 'frame.js', '/__atmos/frame.css': 'frame.css', '/__atmos/ui.css': 'ui.css',
  '/__atmos/no-webrtc.js': 'no-webrtc.js', '/__atmos/tab-drag.js': 'tab-drag.js',
});

/**
 * Which frame origins may use what of other extensions: a library service's
 * modules (imported cross-origin).
 *
 *   framedEntries()     active plugins that run in frames
 *   trustOf(entry)      its trust record ({ permissions }), or null
 *   findService(id)     the catalog's service of that id, or null
 *   isActive(entry)     whether it loads this session
 */
function createFrameAccess({ framedEntries, trustOf, findService, isActive }) {
  const invokes = entry => trustOf(entry)?.permissions.invokes || [];

  /** An active service whose files other plugins' frames may import, or null. */
  function libraryService(id) {
    const entry = findService(id);
    return entry && isActive(entry) && entry.manifest?.library === true ? entry : null;
  }

  /** Origins of the libraries a framed plugin declared (invokes service:<id>), its own left out. */
  function libraryOriginsFor(entry) {
    const origins = new Set();
    for (const target of invokes(entry)) {
      const [kind, id] = target.split(':');
      const library = kind === 'service' ? libraryService(id) : null;
      if (library) origins.add(frames.frameOrigin(library));
    }
    origins.delete(frames.frameOrigin(entry));
    return [...origins];
  }

  /** Whether a frame origin belongs to a plugin that declared this library. */
  function originMayUseLibrary(origin, library) {
    return framedEntries().some(entry => frames.frameOrigin(entry) === origin && invokes(entry).includes(`service:${library.id}`));
  }

  return { libraryService, libraryOriginsFor, originMayUseLibrary };
}

function createAtmosExtHandler({
  framedEntries, trustOf, libraryService, libraryOriginsFor, originMayUseLibrary,
  storageClearing = () => null, sdkDir, storageClearScript, error = console.error,
}) {
  const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  // Core's own scripts and styles: nothing loaded as a document from them.
  const coreFile = { ...noStore, 'Content-Security-Policy': "default-src 'none'" };

  /**
   * A plugin's Content-Security-Policy, built from its permissions. Sent
   * with its frame document and with every file of its own, since a frame
   * may navigate within its origin: its own HTML page, an SVG or a worker's
   * script would otherwise run with no network limits.
   */
  const policyFor = (entry, { scripts = true } = {}) => frames.frameCsp({
    permissions: trustOf(entry)?.permissions,
    inlineScriptHashes: [frames.IMPORT_MAP_HASH],
    libraryOrigins: libraryOriginsFor(entry),
    scripts,
  });
  // Which hosts it may connect to, WebRTC included: on the same responses.
  const connectionsFor = entry => frames.frameConnections({ permissions: trustOf(entry)?.permissions, libraryOrigins: libraryOriginsFor(entry) });
  // Without "webrtc", every document starts with Core's guard (V6). In the
  // shared first-party origin, frames can reach one another, so there, as
  // with the other browser permissions, what one declares the rest could use.
  const keepsWebRTC = entry => frames.keepsWebRTC(trustOf(entry)?.permissions);

  async function serve(request) {
    const url = new URL(request.url);
    const host = url.hostname;
    const owners = framedEntries().filter(entry => frames.frameHost(entry) === host);
    const rel = decodeURIComponent(url.pathname);

    if (rel === '/__atmos/frame.html') {
      const [kind, id] = (url.searchParams.get('ext') || '').split(':');
      const entry = owners.find(candidate => candidate.kind === kind && candidate.id === id);
      if (!entry) return new Response('Forbidden', { status: 403 });
      return new Response(frames.frameDocument({ webrtc: keepsWebRTC(entry) }), {
        headers: { ...noStore, 'Content-Type': MIME_BY_EXT['.html'], 'Content-Security-Policy': policyFor(entry), 'Connection-Allowlist': connectionsFor(entry) },
      });
    }
    // Core's page that deletes what a removed plugin kept in its origin, only while that's done (storage-page.cjs).
    if (host === storageClearing()) {
      if (rel === '/__atmos/storage-clear.html') {
        return new Response('<!doctype html><title></title><script src="/__atmos/storage-clear.js"></script>', {
          headers: { ...noStore, 'Content-Type': MIME_BY_EXT['.html'], 'Content-Security-Policy': "default-src 'none'; script-src 'self'" },
        });
      }
      if (rel === '/__atmos/storage-clear.js') {
        return new Response(await fs.promises.readFile(storageClearScript), {
          headers: { ...coreFile, 'Content-Type': MIME_BY_EXT['.js'] },
        });
      }
    }
    if (SDK_FILES[rel]) {
      if (!owners.length) return new Response('Not found', { status: 404 });
      const filePath = path.join(sdkDir, SDK_FILES[rel]);
      return new Response(await fs.promises.readFile(filePath), {
        headers: { ...coreFile, 'Content-Type': mimeFor(filePath) },
      });
    }

    const match = rel.match(/^\/(plugins|services)\/([a-z0-9][a-z0-9-]*)\/(.+)$/);
    const file = match ? frames.safeRelative(match[3]) : null;
    if (!file) return new Response('Not found', { status: 404 });
    const kind = match[1] === 'plugins' ? 'plugin' : 'service';
    let entry = owners.find(candidate => candidate.kind === kind && candidate.id === match[2]);
    const headers = { 'X-Content-Type-Options': 'nosniff' };
    if (!entry && kind === 'service') {
      // Another plugin's frame importing a library service's modules.
      const library = libraryService(match[2]);
      if (library && frames.frameHost(library) === host) {
        entry = library;
        const origin = request.headers.get('origin');
        if (origin && originMayUseLibrary(origin, library)) {
          headers['Access-Control-Allow-Origin'] = origin;
          headers.Vary = 'Origin';
        }
      }
    }
    if (!entry) return new Response('Not found', { status: 404 });
    const filePath = resolveContainedPath(entry.path, file);
    let buf = filePath ? await readServableFile(filePath, entry.path) : null;
    if (!buf) return new Response('Not found', { status: 404 });
    // Never a stale copy: a developer folder changes under Atmos, and an installed plugin updates live (its
    // frames reload, and a cached module would run the old code beside the new). Files on this disk: cheap to reread.
    headers['Cache-Control'] = 'no-store';
    const type = mimeFor(filePath);
    // A frame may navigate to its plugin's own pages. Without "webrtc",
    // an HTML one gets the guard first, and an SVG one (which could run a
    // script of its own, with WebRTC) runs none; as an image it runs none anyway.
    const guarded = !keepsWebRTC(entry);
    if (guarded && type.startsWith('text/html')) buf = frames.guardDocument(buf);
    headers['Content-Security-Policy'] = policyFor(entry, { scripts: !(guarded && type === 'image/svg+xml') });
    headers['Connection-Allowlist'] = connectionsFor(entry);
    return new Response(buf, { headers: { ...headers, 'Content-Type': type } });
  }

  /** Any answer without a policy of its own (a 404, an error, an SDK file) gets one that reaches nothing. */
  function limited(response) {
    if (!response.headers.has('Content-Security-Policy')) response.headers.set('Content-Security-Policy', "default-src 'none'");
    if (!response.headers.has('Connection-Allowlist')) response.headers.set('Connection-Allowlist', '(response-origin); redirects=allow; webrtc=block');
    return response;
  }

  return {
    async handle(request) {
      try {
        return limited(await serve(request));
      } catch (e) {
        error('[main] atmos-ext protocol error:', e.message);
        return limited(new Response('Error', { status: 500 }));
      }
    },
  };
}

module.exports = { SDK_FILES, createFrameAccess, createAtmosExtHandler };
