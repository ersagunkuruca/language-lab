// Text at real sizes. Positions and lengths count characters (Unicode code
// points), not UTF-16 units, so an emoji is one character. Text that has no
// characters outside the basic plane (most text) takes the fast path, where
// a code point is a JS string index.
//
// Opinion, from REVIEW.md §5.1: text's meaning should become `List Char`,
// represented by JS strings, so everything that works on lists works on
// text. These builtins are the jobs that representation will provide.

import type { Int } from "./int.ts";

const wide = /[\uD800-\uDFFF]/;
const chars = (t: string): string[] => (wide.test(t) ? Array.from(t) : t.split(""));
const small = (i: Int): number => (typeof i === "bigint" ? (i < 0n ? -Infinity : Infinity) : i);

// The last long text found to have no characters outside the basic
// plane: a reader walking one line slices it again and again, and a test
// of the whole line each time made reading it n² (C110 s5b, calc's
// parentheses 10,000 deep). The same string again is the same object, and
// === on it doesn't read it. A text equal to it but another string (the
// evaluator's copy of a program's text, then compiled code's) is compared
// a character at a time: it is kept from then on, so that is once, not at
// every slice (a 27,000-character JSON text read in 8 s, L72e1d3).
let narrow: string | undefined;
const isNarrow = (t: string): boolean => {
  if (t === narrow) { narrow = t; return true; }
  if (wide.test(t)) return false;
  if (t.length > 64) narrow = t;
  return true;
};

export const length = (t: string): Int => (isNarrow(t) ? t.length : Array.from(t).length);

// The characters from `from` up to, not including, `to`. Out-of-range
// positions are clamped, so it never fails: slice("abc", 1, 99) = "bc".
// It walks the text only as far as `to`, so a slice near the start of a long
// line doesn't read the whole line (docs/reports/GAPS.md G19).
export function slice(t: string, from: Int, to: Int): string {
  const a = Math.max(0, small(from)), b = small(to);
  if (b <= a) return "";
  if (isNarrow(t)) return t.slice(a, b);
  let i = 0, at = 0, start = -1;
  for (; at < b && i < t.length; at++) {
    if (at === a) start = i;
    const c = t.charCodeAt(i), d = t.charCodeAt(i + 1);
    i += c >= 0xd800 && c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff ? 2 : 1;
  }
  return start < 0 ? "" : t.slice(start, i);
}

export const characters = chars;
// The extended grapheme clusters (UAX #29, L214c): what a reader sees as
// one character, a flag, an emoji with its skin tone, "e" with a
// combining accent. The host's segmenter (Intl.Segmenter, ICU's rules).
let segmenter: Intl.Segmenter | undefined;
export function graphemes(t: string): string[] {
  segmenter ??= new Intl.Segmenter("und", { granularity: "grapheme" });
  return Array.from(segmenter.segment(t), (s) => s.segment);
}
// Case in a language (L214b): the host's (ICU's) mapping for that tag; a
// tag the host can't read gets the root locale's mapping.
const readable = (tag: string): string => { try { return Intl.getCanonicalLocales(tag)[0] ?? "und"; } catch { return "und"; } };
export const uppercase = (t: string, tag: string): string => t.toLocaleUpperCase(readable(tag));
export const lowercase = (t: string, tag: string): string => t.toLocaleLowerCase(readable(tag));
// The host's language (L214b2): what `my locale()` answers when the world
// doesn't say.
export const hostLocale = (): string => { try { return new Intl.DateTimeFormat().resolvedOptions().locale || "und"; } catch { return "und"; } };
// The host's time zone, an IANA name ("Europe/Istanbul"), for `my time
// zone()` (L188d2).
export const hostZone = (): string => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
// A zone's offset from UTC at an instant, in seconds (L188c2): Intl's
// "GMT+03:00" read back. No answer for a zone the host doesn't know.
const zoneFormats = new Map<string, Intl.DateTimeFormat | null>();
export function zoneOffset(zone: string, seconds: number): number[] {
  let f = zoneFormats.get(zone);
  if (f === undefined) { try { f = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }); } catch { f = null; } zoneFormats.set(zone, f); }
  if (!f || !Number.isFinite(seconds)) return [];
  const name = f.formatToParts(new Date(seconds * 1000)).find((p) => p.type === "timeZoneName")?.value ?? "";
  const m = /^GMT(?:([+-−])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?)?$/.exec(name);
  if (!m) return [];
  if (!m[1]) return [0];
  const off = Number(m[2]) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
  return [m[1] === "+" ? off : -off];
}
// −1, 0 or 1 in a language's collation (L214d): Intl.Collator, one per tag.
const collators = new Map<string, Intl.Collator>();
export function collate(a: string, b: string, tag: string): number {
  const t = readable(tag);
  let c = collators.get(t);
  if (!c) collators.set(t, (c = new Intl.Collator(t)));
  return Math.sign(c.compare(a, b));
}
export const graphemeCount = (t: string): number => { let n = 0; segmenter ??= new Intl.Segmenter("und", { granularity: "grapheme" }); for (const _ of segmenter.segment(t)) n++; return n; };

// Each position where `part` starts, in order, overlapping ones too
// (find("aaa", "aa") is 0 and 1); none if it isn't there (Choice). Every
// position, as LIBRARY.md says (Ersagun 2026-12-09): it gave only the
// first.
export function find(t: string, part: string): Int[] {
  const out: number[] = [];
  for (let i = t.indexOf(part); i >= 0 && i <= t.length; i = t.indexOf(part, i + 1)) {
    out.push(i);
    if (i === t.length) break;
  }
  if (!out.length || !wide.test(t)) return out;
  // Code points, not UTF-16 units: a position inside a pair isn't one.
  const at = new Map<number, number>();
  let k = 0;
  for (let u = 0; u <= t.length; k++) { at.set(u, k); if (u === t.length) break; u += t.codePointAt(u)! > 0xffff ? 2 : 1; }
  return out.filter((u) => at.has(u)).map((u) => at.get(u)!);
}

export const split = (t: string, by: string): string[] => (by === "" ? chars(t) : t.split(by));
export const joinAll = (parts: string[], by: string): string => parts.join(by);

// Code-point order, which is also the order of the characters' numbers.
// UTF-16 order is the same but where the first unit that differs is half
// of a pair (a character past U+FFFF) in one and U+E000 to U+FFFF in the
// other: read there, not by testing each text for pairs first (C59: the
// tests were a sixth of notebook's sorting).
export function less(a: string, b: string): boolean {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  if (i === n) return a.length < b.length;
  const x = a.charCodeAt(i), y = b.charCodeAt(i), px = x >= 0xd800 && x <= 0xdfff, py = y >= 0xd800 && y <= 0xdfff;
  return px === py ? x < y : py;
}

// A one-character text's number, and back. Other texts, and numbers that
// aren't characters, have no answer.
export function code(t: string): Int[] {
  // One UTF-16 unit, or a pair, without splitting the text (C239: scan's
  // `codes of`, a code for every character of every line).
  if (t.length === 1) return [t.charCodeAt(0)];
  if (t.length === 2) { const h = t.charCodeAt(0), l = t.charCodeAt(1); return h >= 0xd800 && h < 0xdc00 && l >= 0xdc00 && l < 0xe000 ? [t.codePointAt(0)!] : []; }
  const cs = chars(t);
  return cs.length === 1 ? [cs[0].codePointAt(0)!] : [];
}
export function fromCode(n: Int): string[] {
  if (typeof n !== "number" || n < 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return [];
  return [String.fromCodePoint(n)];
}

// The Float64 a text spells (L176, GAPS round 10 KL3: clinic read "30.5"
// with a parser of its own): digits with perhaps a point, a sign and an
// exponent, "30.5", "-2", ".5", "1e-3". No answer for anything else, nor
// for a number too big to be a Float64 (a Float64 is finite, L125). The
// nearest Float64 to the decimal, as JavaScript's Number and C's strtod
// round it. -0 reads as 0, as show never shows it.
export function readNumber(t: string): number[] {
  if (!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(t)) return [];
  const x = Number(t);
  return Number.isFinite(x) ? [x === 0 ? 0 : x] : [];
}
