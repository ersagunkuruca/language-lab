// Int: whole numbers that never overflow (NUMBERS.md, stage 1).
//
// The meaning is the mathematical integers. The representation is a JS
// number while it is small (|x| < 2^48), and a BigInt beyond, so small
// numbers are as fast as floats and big ones are exact. It is canonical:
// every integer has exactly one spelling (a small integer is never a
// BigInt, a big one never a number), so `===`, `equal` and hashing stay
// correct.
//
// Why 2^48 and not 2^53, where a double stops telling whole numbers apart:
// the solver, checking an answer it worked out in floats, takes two
// numbers within 1e-9 of each other for one (run.ts `close`), and a value
// doesn't say whether it is an Int or a Float64. It compares two different
// whole numbers below the bound exactly (relate.ts unify). Below 2^48 a gap
// of 1 is at least 32 of a double's steps, more than rounding makes, so no
// Float64 answer is lost by it; near 2^53 one would be. The bound was 2^28
// while `equal` itself was near on Float64s (until L197).
export const SMALL = 2 ** 48;
const BIG = 2n ** 48n;
const small = (x: number) => x < SMALL && x > -SMALL;

export type Int = number | bigint;

export const isInt = (x: unknown): x is Int => (typeof x === "bigint" ? x >= BIG || x <= -BIG : Number.isInteger(x) && small(x as number));

// The one spelling of a BigInt.
export const norm = (b: bigint): Int => (b < BIG && b > -BIG ? Number(b) : b);
const big = (x: Int) => (typeof x === "bigint" ? x : BigInt(x));

// A literal: digits in a string when they don't fit a safe integer, and a
// number past 2^48 is one too.
export const intLit = (v: number | string): Int => (typeof v === "number" && small(v) ? v : norm(BigInt(v)));

// A sum or product of two small numbers is rounded only past 2^53, and what
// is past it rounds to no less, so a result under 2^48 is exactly right and
// the fast path needs only that check.
export function add(a: Int, b: Int): Int {
  if (typeof a === "number" && typeof b === "number") { const r = a + b; if (small(r)) return r; }
  return norm(big(a) + big(b));
}
export function sub(a: Int, b: Int): Int {
  if (typeof a === "number" && typeof b === "number") { const r = a - b; if (small(r)) return r; }
  return norm(big(a) - big(b));
}
export function mul(a: Int, b: Int): Int {
  if (typeof a === "number" && typeof b === "number") { const r = a * b; if (small(r)) return r === 0 ? 0 : r; }
  return norm(big(a) * big(b));
}
// floor(a / 2^n), an arithmetic shift: Fixed's product (FIXED-POINT.md)
// rounds this way on every target. A negative n shifts up.
// A number of 32 bits shifts as JavaScript's 32-bit operations do (C201:
// through BigInt, a Collatz walk in bits was about 10 times slower than in
// Float64), a longer one by a division, exact by a power of two.
export function shiftDown(a: Int, n: Int): Int {
  if (typeof a === "number" && typeof n === "number") {
    if (n >= 0) return n > 47 ? (a < 0 ? -1 : 0) : (a | 0) === a ? a >> Math.min(n, 31) : Math.floor(a / 2 ** n);
    if (n > -48) { const r = a * 2 ** -n; if (small(r)) return r; }
  }
  return norm(big(a) >> big(n));
}
// Bits of two's complement with ones going on forever for a negative
// (BigInt's and, or, xor): Word8 to Word64 keep the low bits (L193). Two
// small numbers' are worked out as their low 32 bits and the rest.
const TOP = 2 ** 32;
const bits = (top: number, low: number): number => top * TOP + (low >>> 0);
const top = (x: number): number => Math.floor(x / TOP);
export function bitAnd(a: Int, b: Int): Int {
  if (typeof a === "number" && typeof b === "number") { const r = (a | 0) === a && (b | 0) === b ? a & b : bits(top(a) & top(b), a & b); if (small(r)) return r; }
  return norm(big(a) & big(b));
}
export function bitOr(a: Int, b: Int): Int {
  if (typeof a === "number" && typeof b === "number") { const r = (a | 0) === a && (b | 0) === b ? a | b : bits(top(a) | top(b), a | b); if (small(r)) return r; }
  return norm(big(a) | big(b));
}
export function bitXor(a: Int, b: Int): Int {
  if (typeof a === "number" && typeof b === "number") { const r = (a | 0) === a && (b | 0) === b ? a ^ b : bits(top(a) ^ top(b), a ^ b); if (small(r)) return r; }
  return norm(big(a) ^ big(b));
}
export const neg = (a: Int): Int => (typeof a === "number" ? (a === 0 ? 0 : -a) : norm(-a));
export const abs = (a: Int): Int => (less(a, 0) ? neg(a) : a);
export const less = (a: Int, b: Int): boolean => a < b;

// Division rounds down and the remainder has the divisor's sign, so
// a = b · quotient + remainder always, and remainder(-1, 3) = 2. Dividing by
// zero has no answer: these are Choice.
export function quotient(a: Int, b: Int): Int[] {
  if (b === 0) return [];
  if (typeof a === "number" && typeof b === "number") {
    // a − r is an exact multiple of b, so the division is exact.
    const d = a - floorMod(a, b);
    if (small(d)) { const q = d / b; return [q === 0 ? 0 : q]; }
  }
  const x = big(a), y = big(b), q = x / y, r = x % y;
  return [norm(r !== 0n && (r < 0n) !== (y < 0n) ? q - 1n : q)];
}
const floorMod = (a: number, b: number) => { const r = a % b; return r !== 0 && (r < 0) !== (b < 0) ? r + b : r; };
export function remainder(a: Int, b: Int): Int[] {
  if (b === 0) return [];
  if (typeof a === "number" && typeof b === "number") { const r = floorMod(a, b); return [r === 0 ? 0 : r]; }
  const y = big(b), r = big(a) % y;
  return [norm(r !== 0n && (r < 0n) !== (y < 0n) ? r + y : r)];
}

// a = b · x for a whole x: none when b doesn't divide a; for b = 0, x is
// anything when a is 0 (null), else there is none.
export function divides(a: Int, b: Int): Int[] | null {
  if (b === 0) return a === 0 ? null : [];
  const r = big(a) % big(b);
  return r === 0n ? [norm(big(a) / big(b))] : [];
}
// The whole x with x · x = a: two, one (0) or none. Newton's method on
// BigInts, from above.
export function squareRoots(a: Int): Int[] {
  const n = big(a);
  if (n < 0n) return [];
  if (n === 0n) return [0];
  // 1 has two, as every square but 0 (it gave only 1: x · x = 1 lost −1).
  if (n === 1n) return [1, -1];
  let x = n, y = (x + 1n) / 2n;
  while (y < x) [x, y] = [y, (y + n / y) / 2n];
  return x * x === n ? [norm(x), norm(-x)] : [];
}

// A negative power isn't whole: no answer.
export function power(a: Int, n: Int): Int[] {
  if (less(n, 0)) return [];
  if (typeof a === "number" && typeof n === "number") { const r = a ** n; if (Math.abs(r) < 2 ** 28) return [r]; }
  return [norm(big(a) ** big(n))];
}

// Divided by their greatest common divisor (Euclid's algorithm), the
// second made positive: a fraction in lowest terms. (n, 0) gives (±1, 0).
export function lowestTerms(a: Int, b: Int): [Int, Int] {
  let x = big(abs(a)), y = big(abs(b));
  while (y !== 0n) [x, y] = [y, x % y];
  if (x === 0n) return [0, 0];
  const sign = less(b, 0) ? -1n : 1n;
  return [norm((sign * big(a)) / x), norm((sign * big(b)) / x)];
}

export const show = (a: Int): string => String(a);
// The nearest float; exact up to 2^53.
export const toNumber = (a: Int): number => Number(a);
// Rounds down. Infinity and NaN aren't whole numbers: no answer here, and
// where a program uses one it stops (run.ts, L218).
export function wholePart(x: number): Int[] {
  return Number.isFinite(x) ? [floorOf(x)] : [];
}
// x (finite) rounded down, as an Int: compiled code's `whole part`, with no
// list of answers made for each (C270: a looper's place in its tape, each
// sample).
export function floorOf(x: number): Int {
  const f = Math.floor(x);
  return small(f) ? (f === 0 ? 0 : f) : norm(BigInt(f));
}
// Only the spelling `show` produces: no leading zeros, no plus sign, no
// spaces. So reading is `show` run backwards, and it has one answer or none.
// An Int literal's stored value: a number while it is exact (to 2⁵³), past
// that its digits, the same as saved.ts numOf reads it back.
export const litValue = (n: Int): number | string => (Number.isSafeInteger(Number(n)) ? Number(n) : String(n));

export function read(t: string): Int[] {
  if (!/^-?(0|[1-9][0-9]*)$/.test(t) || t === "-0") return [];
  return [norm(BigInt(t))];
}

// A fraction literal's parts in lowest terms: 3 is 3/1, "6/-8" isn't one
// (the sign goes on top), "6/8" is 3/4. Null when it isn't a fraction or
// the bottom is 0. (arith.ts spells such a literal as ratio(top, bottom).)
export function ratioParts(v: number | string): [bigint, bigint] | null {
  const m = typeof v === "number" ? (Number.isInteger(v) ? [String(v), "1"] : null) : /^\s*(-?\d+)\s*(?:\/\s*(\d+)\s*)?$/.exec(v)?.slice(1, 3).map((x) => x ?? "1");
  if (!m) return null;
  const [p, q] = m.map((x) => BigInt(x as string));
  if (q === 0n) return null;
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
  const g = gcd(p, q);
  return [p / g, q / g];
}

// A Float64 literal's digits, as written, as top/bottom: 0.25 is 25/100.
// Also a typed literal's digits written as text ("0.25" at Rational).
export function decimal(x: number | string): string {
  const m = /^(-?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(String(x).trim());
  if (!m || !(m[2] + (m[3] ?? ""))) return "0";
  const digits = BigInt(m[2] + (m[3] ?? "")), exp = Number(m[4] ?? 0) - (m[3] ?? "").length;
  const [top, bottom] = exp >= 0 ? [digits * 10n ** BigInt(exp), 1n] : [digits, 10n ** BigInt(-exp)];
  return `${m[1]}${top}/${bottom}`;
}

// A plain number literal as top/bottom, exactly as written: its digits
// where they were kept (model.ts `digits`, L299f), else its value's.
export const writtenParts = (value: number, digits?: string): [bigint, bigint] => ratioParts(decimal(digits ?? value)) ?? [0n, 1n];
// Whether it was written as a whole number: 12345678901234567890.5 isn't,
// though the Float64 nearest it is.
export const writtenWhole = (value: number, digits?: string): boolean => (digits === undefined ? Number.isInteger(value) : writtenParts(value, digits)[1] === 1n);
// The digits to keep for a number written as `text`: none when the
// Float64 it reads as spells the same number.
export const keptDigits = (text: string): string | undefined => {
  const v = Number(text);
  if (!Number.isFinite(v) || !/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text.trim())) return undefined;
  const [a, b] = [decimal(text), decimal(v)].map((d) => ratioParts(d));
  return a && b && a[0] === b[0] && a[1] === b[1] ? undefined : text.trim();
};
