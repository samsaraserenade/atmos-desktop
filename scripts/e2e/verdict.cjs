'use strict';
/**
 * A report's verdict: what it must say, by name. Each one that isn't so is printed as FAIL and the check ends with
 * exit code 1; a report nobody reads can't pass on its own (30 December: atmos.fetch() was broken in a release while a
 * check printed exactly that and ended well).
 *   verdict({ 'a changed file blocks it': r.run4 === 'blocked', ... })   -> whether all of it is so
 */
function verdict(checks) {
  const names = Object.keys(checks);
  const failed = names.filter(name => checks[name] !== true);
  for (const name of failed) console.log(`FAIL ${name}`);
  console.log(`${names.length - failed.length}/${names.length} so`);
  if (failed.length || !names.length) process.exitCode = 1;
  return !failed.length && names.length > 0;
}
const none = list => Array.isArray(list) && list.length === 0;
module.exports = { verdict, none };
