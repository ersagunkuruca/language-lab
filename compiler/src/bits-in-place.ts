// Bits of Ints written out where they are asked for, in compiled JavaScript
// (I3018). int.ts's and, or, xor and shift down take Ints of any size; a
// checksum or a hash asks them of small numbers at every byte, as calls.
//
// An Int is a JavaScript number while it is small (|x| < 2^48) and a BigInt
// past it, and JavaScript's own bit operators read a number's low 32 bits.
// So each case asks what makes the operator's answer the Int's, and calls
// int.ts when that doesn't hold:
//   - `a and c`, c a written number in 0 … 2^32 − 1: a is a number. The bits
//     of a above c's don't count, and a negative number's low 32 bits are
//     its two's complement's, as Ints' are.
//   - `a and b`: both are numbers and one of them is in 0 … 2^32 − 1.
//   - or, xor: both are in 0 … 2^32 − 1 (`x >>> 0 === x`), so no higher bit
//     is set and neither goes on with ones as a negative does.
//   - `a shifted down by k`, k a written number in 0 … 47: a is a number.
//     Dividing by 2^k is exact, and the floor rounds as Ints do.
//   - `a shifted down by n`: a is in 0 … 2^32 − 1 and n in 0 … 31, as
//     JavaScript shifts by n's low five bits.
// `>>> 0` reads the 32 bits an operator gives as a number not below 0.

const WORD = 2 ** 32;
const literal = (x: string): number | null => { const m = /^\(?(-?\d+)\)?$/.exec(x); return m ? Number(m[1]) : null; };
const number = (x: string) => `typeof ${x} === "number"`;
const word = (x: string) => `${x} >>> 0 === ${x}`;

export const BITS: Record<string, string> = { "int.bitAnd": "&", "int.bitOr": "|", "int.bitXor": "^", "int.shiftDown": ">>>" };

// The text, or null where only the call will do. `a` and `b` are locals or
// written numbers, so they can be named more than once.
export function bitsInPlace(fn: string, a: string, b: string, call: string): string | null {
  const x = literal(a), y = literal(b);
  if (x !== null && y !== null) return null;
  if (fn === "int.shiftDown") {
    if (x !== null) return null;
    if (y !== null) return y < 0 || y > 47 ? null : y === 0 ? a : `(${number(a)} ? Math.floor(${a} / ${2 ** y}) : ${call})`;
    return `(${number(a)} && ${word(a)} && ${number(b)} && ${b} >= 0 && ${b} < 32 ? ${a} >>> ${b} : ${call})`;
  }
  const lit = x ?? y, v = x === null ? a : b;
  if (lit !== null && (lit < 0 || lit >= WORD)) return null;
  if (fn === "int.bitAnd") {
    if (lit !== null) return `(${number(v)} ? ${lit < WORD / 2 ? `${v} & ${lit}` : lit === WORD - 1 ? `${v} >>> 0` : `(${v} & ${lit}) >>> 0`} : ${call})`;
    return `(${number(a)} && ${number(b)} && (${word(a)} || ${word(b)}) ? (${a} & ${b}) >>> 0 : ${call})`;
  }
  const words = lit !== null ? `${number(v)} && ${word(v)}` : `${number(a)} && ${word(a)} && ${number(b)} && ${word(b)}`;
  return `(${words} ? (${a} ${BITS[fn]} ${b}) >>> 0 : ${call})`;
}
