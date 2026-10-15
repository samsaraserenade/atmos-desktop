/**
 * Which extensions are official: one rule for every gate that asks, so they
 * can't disagree. Core's hand-over of files opened in Atmos Files
 * (files-handover.cjs), atmos.files.onOpen (extension-bridge.js), the trust
 * check that blocks a community extension declaring what only official ones
 * may (extension-trust.cjs), and the fake Atmos extensions test against
 * (testing/fake-atmos.mjs) all use it.
 *
 * A tier is where Atmos found an extension and who signed it
 * (extension-catalog.cjs), never what its manifest says:
 *
 *   system       part of Atmos itself (core/system)
 *   first-party  official: bundled with Atmos, or signed by an official key
 *   third-party  community: anything else, a developer's folder too
 *
 * Official is every tier Atmos vouches for, system and first-party; a
 * community extension, or a tier this doesn't know, never is.
 */
export const TIERS = Object.freeze(['system', 'first-party', 'third-party']);
export const OFFICIAL_TIERS = Object.freeze(['system', 'first-party']);

/** Whether an extension of `tier` is official. */
export const isOfficial = tier => OFFICIAL_TIERS.includes(tier);

/**
 * Whether Core marks an extension of `tier` "Community" where its name
 * shows as one of Atmos's own things (community-mark.js): every extension
 * Atmos doesn't vouch for. Something with no tier (Core's own Terminal,
 * another program's window) isn't an extension, and isn't marked.
 */
export const isCommunity = tier => typeof tier === 'string' && tier !== '' && !isOfficial(tier);

/** Permissions only an official extension may have: "web" (web pages), "opens" (files opened in Atmos Files). */
export const OFFICIAL_ONLY_KEYS = Object.freeze(['web', 'opens']);

/** Whether an extension of `tier` may declare "opens" and be handed files opened in Atmos Files. */
export const mayOpenFiles = tier => isOfficial(tier);
