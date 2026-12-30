'use strict';
/**
 * Links a plugin asks Atmos to open (the Fable review's A5).
 *
 * A sandboxed plugin's frames can't open windows themselves: their
 * iframes have no `allow-popups` (plugin-frame-host.js). The SDK in
 * every frame sends link clicks and window.open to Atmos instead
 * (`links.open`), and Atmos decides here:
 *
 *   full or system       opened, as before
 *   sandboxed, clicked   opened: its frame has the keyboard, and you just
 *                        clicked inside it or Chromium just gave it a key
 *                        (its window's own input: main.js, input-clocks.cjs
 *                        actedInFrame), not only somewhere in its window
 *   community otherwise  asked first ("Weather wants to open …"): from a
 *                        timer, a background frame, or a tap (Electron
 *                        reports no touch inside a frame, so a tapped link
 *                        asks rather than doing nothing)
 *   blocked, or a question already up for it   refused
 *
 * Only http(s) and mailto, as Atmos opens anywhere else; a mailto: keeps
 * only its address, cc, bcc, subject, body and in-reply-to (safeMailto).
 */

const { withoutInvisibles } = require('./plugin-frames.cjs');

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const MAX_URL = 8192;
const NOT_SHOWN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g; // line breaks, control and direction characters
const CLICK_MS = 5000; // Chrome's transient user activation

// The fields of a mailto: link handed on (RFC 6068's, and a reply's); any
// other (attach=, attachment=, a mail program's own) is dropped: some mail
// programs attach the local file such a field names.
const MAILTO_FIELDS = new Set(['to', 'cc', 'bcc', 'subject', 'body', 'in-reply-to']);

/**
 * A mailto: address with only MAILTO_FIELDS in its query, each as written
 * (not re-encoded: mail programs read "+" literally); anything else as it is.
 */
function safeMailto(url) {
  const text = String(url);
  if (!/^mailto:/i.test(text)) return text;
  const query = text.indexOf('?');
  if (query < 0) return text;
  const hash = text.indexOf('#', query);
  const end = hash < 0 ? text.length : hash;
  const fields = text.slice(query + 1, end).split('&').filter(field => {
    let name = field.split('=')[0];
    try { name = decodeURIComponent(name); } catch { return false; }
    return MAILTO_FIELDS.has(name.trim().toLowerCase());
  });
  return `${text.slice(0, query)}${fields.length ? `?${fields.join('&')}` : ''}`;
}

/** The address to open, normalised, or null if it isn't one Atmos opens. */
function externalLink(url) {
  if (typeof url !== 'string' || !url || url.length > MAX_URL) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (!EXTERNAL_PROTOCOLS.has(parsed.protocol)) return null;
  if (parsed.protocol !== 'mailto:' && !parsed.hostname) return null;
  return parsed.protocol === 'mailto:' ? safeMailto(parsed.href) : parsed.href;
}

/**
 * 'open', 'ask' or 'refuse' for a link from a plugin.
 * `focused`: its frame had the keyboard (the Atmos page says); `actedAt`:
 * the last click or key in the window it's in (ms).
 */
function linkDecision({ access, focused = false, actedAt = 0, now = Date.now(), blocked = false, asking = false }) {
  if (access !== 'sandboxed') return 'open';
  if (blocked) return 'refuse';
  if (focused === true && now - actedAt >= 0 && now - actedAt < CLICK_MS) return 'open';
  return asking ? 'refuse' : 'ask';
}

/** What the question says: where the link goes, in a few words on one line. */
function describeLink(href) {
  const parsed = new URL(href);
  if (parsed.protocol === 'mailto:') {
    let to = parsed.pathname;
    try { to = decodeURIComponent(to); } catch { /* as written */ }
    return `an email to ${withoutInvisibles(to.replace(NOT_SHOWN, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120) || 'someone'}`;
  }
  return parsed.host;
}

module.exports = { externalLink, safeMailto, linkDecision, describeLink, CLICK_MS, EXTERNAL_PROTOCOLS, MAILTO_FIELDS };
