/**
 * The mark Core draws beside a community extension's name wherever Atmos
 * shows it as one of its own things (decision Q22): the title bar of its
 * panel's window and of a floating panel in Atmos's window, its taskbar
 * entry, Alt+Tab and Task View, the command bar, its sidebar widgets'
 * headers and its settings section. A community extension could call
 * itself "Settings" or "Atmos Wallet"; this says it isn't Atmos's.
 *
 * Whether a name is marked comes from Core's own record of the extension
 * (its tier, extension-catalog.cjs: where Atmos found it and who signed it;
 * sdk/extension-tiers.mjs isCommunity), never from anything the extension
 * or its frame says. The mark is drawn in Core's page, outside the
 * extension's frame, so the extension can't cover, restyle or remove it.
 * Every word of it is Core's: nothing of the extension's goes into it.
 *
 * Where it's drawn, the name beside it gives way (an ellipsis), never the
 * mark. Where only text can go (a tooltip, a screen reader's label, a
 * list's option), the name is followed by the mark's word.
 */

export const COMMUNITY_MARK = 'Community';
export const COMMUNITY_MARK_TITLE = 'Made by someone other than Atmos. Atmos draws this mark: the extension can’t change or hide it.';

/** The mark as markup (Core's own, the same every time): a small outlined pill. */
export function communityMarkHtml() {
  return `<span class="atmos-community-mark" title="${COMMUNITY_MARK_TITLE}">${COMMUNITY_MARK}</span>`;
}

/** The mark as an element of `doc` (a page that builds its elements rather than markup). */
export function communityMarkElement(doc = document) {
  const mark = doc.createElement('span');
  mark.className = 'atmos-community-mark';
  mark.title = COMMUNITY_MARK_TITLE;
  mark.textContent = COMMUNITY_MARK;
  return mark;
}

/** A name as text where no mark can be drawn (a screen reader's label, a list's option): "Name · Community". */
export function markedName(name, community) {
  return community === true ? `${name} · ${COMMUNITY_MARK}` : String(name);
}

/** A name as a tooltip: the name, and on a line of its own (so a long name can't push it away) what the mark means. */
export function markedTitle(name, community) {
  return community === true ? `${name}\n${COMMUNITY_MARK}: made by someone other than Atmos` : String(name);
}
