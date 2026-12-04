// Fractional positions: each item's place in its folder is a string key, and a new key can always
// be made between two others, so inserting or moving never renumbers the neighbours.
//
// Keys are an "integer" part whose first character gives its length (a0, a1 … az, b00 …), then an
// optional fraction. Adding at the start or end steps the integer, so keys stay a few characters
// long however many bookmarks are appended; inserting between two neighbours uses the fraction.
// (The same scheme as the widely used "fractional-indexing" approach, written out here.)

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SMALLEST_INTEGER = `A${DIGITS[0].repeat(26)}`;

function integerLength(head) {
  if (head >= 'a' && head <= 'z') return head.charCodeAt(0) - 97 + 2;
  if (head >= 'A' && head <= 'Z') return 90 - head.charCodeAt(0) + 2;
  throw new RangeError(`invalid position key head: ${head}`);
}

function integerPart(key) {
  const len = integerLength(key[0]);
  if (len > key.length) throw new RangeError(`invalid position key: ${key}`);
  return key.slice(0, len);
}

function validate(key) {
  if (key === SMALLEST_INTEGER) throw new RangeError(`invalid position key: ${key}`);
  const i = integerPart(key);
  if (key.slice(i.length).endsWith(DIGITS[0])) throw new RangeError(`invalid position key: ${key}`);
}

function midpoint(a, b) {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? DIGITS[0]) === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

function increment(x) {
  const [head, ...digs] = x.split('');
  let carry = true;
  for (let i = digs.length - 1; carry && i >= 0; i--) {
    const d = DIGITS.indexOf(digs[i]) + 1;
    if (d === DIGITS.length) digs[i] = DIGITS[0];
    else {
      digs[i] = DIGITS[d];
      carry = false;
    }
  }
  if (!carry) return head + digs.join('');
  if (head === 'Z') return `a${DIGITS[0]}`;
  if (head === 'z') return null;
  const h = String.fromCharCode(head.charCodeAt(0) + 1);
  if (h > 'a') digs.push(DIGITS[0]);
  else digs.pop();
  return h + digs.join('');
}

function decrement(x) {
  const [head, ...digs] = x.split('');
  let borrow = true;
  for (let i = digs.length - 1; borrow && i >= 0; i--) {
    const d = DIGITS.indexOf(digs[i]) - 1;
    if (d === -1) digs[i] = DIGITS.at(-1);
    else {
      digs[i] = DIGITS[d];
      borrow = false;
    }
  }
  if (!borrow) return head + digs.join('');
  if (head === 'a') return `Z${DIGITS.at(-1)}`;
  if (head === 'A') return null;
  const h = String.fromCharCode(head.charCodeAt(0) - 1);
  if (h < 'Z') digs.push(DIGITS.at(-1));
  else digs.pop();
  return h + digs.join('');
}

// A key strictly between a and b. null means "start" for a and "end" for b.
export function keyBetween(a, b) {
  a = a ?? null;
  b = b ?? null;
  if (a !== null) validate(a);
  if (b !== null) validate(b);
  if (a !== null && b !== null && a >= b) throw new RangeError(`keyBetween: ${a} >= ${b}`);
  if (a === null) {
    if (b === null) return `a${DIGITS[0]}`;
    const ib = integerPart(b);
    const fb = b.slice(ib.length);
    if (ib === SMALLEST_INTEGER) return ib + midpoint('', fb);
    if (ib < b) return ib;
    const res = decrement(ib);
    if (res === null) throw new RangeError('cannot decrement any more');
    return res;
  }
  if (b === null) {
    const ia = integerPart(a);
    const fa = a.slice(ia.length);
    const i = increment(ia);
    return i === null ? ia + midpoint(fa, null) : i;
  }
  const ia = integerPart(a);
  const fa = a.slice(ia.length);
  const ib = integerPart(b);
  const fb = b.slice(ib.length);
  if (ia === ib) return ia + midpoint(fa, fb);
  const i = increment(ia);
  if (i === null) throw new RangeError('cannot increment any more');
  if (i < b) return i;
  return ia + midpoint(fa, null);
}

// Sort helper: by key, then by id so equal keys (two devices inserting at once) still agree.
// Keys use only [0-9A-Za-z], so '~' sorts after every key (used for "put at the end").
export const comparePos = (a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
