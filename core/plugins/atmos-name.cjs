'use strict';
/**
 * Whether a name somebody else wrote is Atmos's: only Atmos's own files and keys get to use it.
 */

// Letters that look like those of "atmos" in another script, lower-cased
// (Unicode's confusables): Cyrillic а т м о ѕ, Greek α τ μ ο, small
// capitals, Armenian օ, and a zero for an o.
const LOOKALIKE = Object.freeze({
  а: 'a', ɑ: 'a', α: 'a', ᴀ: 'a', т: 't', τ: 't', ᴛ: 't', м: 'm', μ: 'm', ᴍ: 'm',
  о: 'o', ο: 'o', ᴏ: 'o', օ: 'o', 0: 'o', ѕ: 's', ꜱ: 's',
});
const caseOf = letter => (/\p{Lu}/u.test(letter) ? 'upper' : /\p{Ll}/u.test(letter) ? 'lower' : null);

/**
 * Whether a title reads as one of Atmos's own windows' ("Atmos", "ATMOS",
 * "Atmos Taskbar"…: hyprland.lua's rules and the window model know them by
 * these), however it's spelt: compared as it looks (compatibility forms as
 * their letters, ＡＴＭＯＳ or 𝐀𝐭𝐦𝐨𝐬; accents, and what can't be seen,
 * left out; lower-cased; a lookalike from another script as its Latin
 * letter), after any spaces or marks it starts with. "Atmos" by itself, or
 * run into what follows ("Atmos-Browser", "AtmosBrowser", "Atmos2"); not a
 * longer word ("Atmospheric", "ATMOSPHERE").
 */
function readsAsAtmos(title) {
  const letters = [...String(title).normalize('NFKD').replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, '')];
  let at = 0;
  while (at < letters.length && /[\s\p{Z}\p{P}\p{S}]/u.test(letters[at])) at += 1;
  const word = letters.slice(at, at + 5);
  if (word.map(letter => LOOKALIKE[letter.toLowerCase()] || letter.toLowerCase()).join('') !== 'atmos') return false;
  const next = letters[at + 5];
  return !next || !caseOf(next) || caseOf(next) !== caseOf(word[4]);
}

/**
 * Whether a maker's name is Atmos's and nothing more, however it's spelt ("Atmos", " ATMOS ", with a letter from
 * another script or a character that can't be seen). "Atmos Weather" isn't: it only has the word in it.
 */
function isAtmos(name) {
  if (typeof name !== 'string') return false;
  const letters = name.normalize('NFKD').replace(/[\p{M}\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\p{P}\s]/gu, '');
  return [...letters].map(letter => LOOKALIKE[letter.toLowerCase()] || letter.toLowerCase()).join('') === 'atmos';
}

module.exports = { readsAsAtmos, isAtmos };
