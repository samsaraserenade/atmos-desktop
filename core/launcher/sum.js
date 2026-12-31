/**
 * A sum typed in the launcher ("240*0.2", "62,000/58,400", "(3+4)^2",
 * "1840-5%"), worked out. Read here, never run as code. Null for anything
 * that isn't one: a sum has two numbers and something to do between them.
 */
const TOKEN = /\s*(?:(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+,\d{1,2}(?![\d,])|\d+(?:\.\d*)?|\.\d+)|([-+*/^()%]))/y;

function tokensOf(text) {
  const plain = text.replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/\*\*/g, '^').replace(/(?<=[\d).%]\s*)x(?=\s*[-(.\d])/gi, '*').trimEnd();
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < plain.length) {
    const match = TOKEN.exec(plain);
    if (!match) return null;
    // 62,000 is thousands; 3,5 is three and a half, as most of Europe writes it.
    tokens.push(match[1] !== undefined ? Number(/^\d+,\d{1,2}$/.test(match[1]) ? match[1].replace(',', '.') : match[1].replace(/,/g, '')) : match[2]);
  }
  // Still typing: "240*2+" is 240*2 until there's more.
  while (tokens.length && typeof tokens.at(-1) === 'string' && '+-*/^('.includes(tokens.at(-1))) tokens.pop();
  return tokens;
}

/** Its answer as a number, or null. */
export function workOut(text) {
  if (typeof text !== 'string' || text.length > 200 || !/\d/.test(text)) return null;
  const tokens = tokensOf(text);
  if (!tokens) return null;
  let at = 0, did = 0;
  const next = () => tokens[at];
  const wrong = () => { throw new Error('not a sum'); };
  // Each gives { value, percent }: 5% is 0.05, and of what's before it after a + or - (1840-5%).
  const atom = () => {
    const token = tokens[at++];
    if (typeof token === 'number') return token;
    if (token !== '(') return wrong();
    const { value } = sum();
    if (next() === ')') at += 1; else if (at < tokens.length) wrong(); // left open at the end: closed
    return value;
  };
  const part = () => {
    let value = atom(), percent = false;
    while (next() === '%') { at += 1; value /= 100; percent = true; }
    if (next() === '^') { at += 1; did += 1; value **= signed().value; percent = false; }
    return { value, percent };
  };
  const signed = () => {
    if (next() === '-') { at += 1; const { value, percent } = signed(); return { value: -value, percent }; }
    if (next() === '+') { at += 1; return signed(); }
    return part();
  };
  const product = () => {
    let left = signed();
    while (next() === '*' || next() === '/') {
      const times = tokens[at++] === '*', right = signed().value;
      did += 1;
      left = { value: times ? left.value * right : left.value / right, percent: false };
    }
    return left;
  };
  function sum() {
    let left = product();
    while (next() === '+' || next() === '-') {
      const sign = tokens[at++] === '+' ? 1 : -1, right = product();
      did += 1;
      left = { value: left.value + sign * (right.percent ? left.value * right.value : right.value), percent: false };
    }
    return left;
  }
  try {
    const { value } = sum();
    return at === tokens.length && did && Number.isFinite(value) ? value : null;
  } catch { return null; }
}

/** The answer as it's shown (62,000.5) and as it's copied (62000.5), or null. Twelve figures: no 0.30000000000000004; a whole number has all of its own. */
export function sumAnswer(text) {
  const value = workOut(text);
  if (value === null) return null;
  const tidy = (Number.isSafeInteger(value) ? value : Number(value.toPrecision(12))) + 0; // (-0 is 0)
  const copy = String(tidy);
  const [whole, rest] = copy.split('.');
  return { copy, shown: copy.includes('e') ? copy : whole.replace(/\B(?=(\d{3})+$)/g, ',') + (rest ? `.${rest}` : '') };
}
