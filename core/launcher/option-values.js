// A command's options (the launcher's chips), apart from the rest of the launcher: every plugin's bridge reads them too.
export const OPTION_ID = /^[a-z0-9_-]{1,40}$/i;

/** Option values: { id: text | true/false }, a few, as a frame presets them or a command's result sets them. */
export function cleanOptionValues(options) {
  const out = {};
  if (!options || typeof options !== 'object' || Array.isArray(options)) return out;
  for (const [id, value] of Object.entries(options).slice(0, 8)) {
    if (!OPTION_ID.test(id)) continue;
    if (typeof value === 'boolean') out[id] = value;
    else if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) out[id] = String(value).slice(0, 200);
  }
  return out;
}
