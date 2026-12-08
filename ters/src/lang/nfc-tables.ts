// The tables Unicode Normalization Form C needs (C409), read off the
// host's String.prototype.normalize when the library is built, for the
// cases module's `table normalized` (cases-source.ts): WebAssembly and C
// have no host to ask. `nfcBy` is the algorithm the module writes in Ters,
// here in JS so test/nfc-tables.test.ts can check the tables against the
// host over every code point and random text.
//
// UAX #15: take the text apart into its full canonical decomposition (a
// Hangul syllable into its jamo by arithmetic), put each run of marks in
// order by combining class (stable), then compose: each character after
// the last starter joins it when a pair names them both and no character
// between has a class of 0 or one at least its own.

export const HANGUL_S = 0xac00, HANGUL_L = 0x1100, HANGUL_V = 0x1161, HANGUL_T = 0x11a7;
export const HANGUL_SYLLABLES = 11172, HANGUL_VS = 21, HANGUL_TS = 28;

export interface SavedNfc {
  unicode: string;
  // Below this every character is a starter, its own NFC, and second in
  // no pair: text all below it is NFC as it is.
  below: number;
  // A character and its full canonical decomposition (not Hangul's).
  decompositions: [number, number[]][];
  // A mark and its combining class as a rank: the classes' order, 1 the
  // lowest; equal classes equal ranks.
  classes: [number, number][];
  // Two characters and the one they compose to (not Hangul's).
  pairs: [number, number, number][];
}

const ch = (c: number) => String.fromCodePoint(c);
const cps = (s: string) => [...s].map((x) => x.codePointAt(0)!);
const isSurrogate = (c: number) => c >= 0xd800 && c <= 0xdfff;
const isHangul = (c: number) => c >= HANGUL_S && c < HANGUL_S + HANGUL_SYLLABLES;

export function buildNfc(): SavedNfc {
  const decompositions: [number, number[]][] = [];
  const all: number[] = [];
  for (let c = 0; c <= 0x10ffff; c++) if (!isSurrogate(c)) all.push(c);
  for (const c of all) {
    if (isHangul(c)) continue;
    const d = ch(c).normalize("NFD");
    if (d !== ch(c)) decompositions.push([c, cps(d)]);
  }
  // Marks: NFD puts two in a row the other way round when the first's
  // class is higher; U+0345's (240) is the highest, so every other mark
  // swaps after it.
  const swaps = (a: string, b: string) => ("a" + a + b).normalize("NFD") !== "a" + a + b;
  const marks = all.filter((c) => c === 0x345 || (ch(c).normalize("NFD") === ch(c) && swaps("ͅ", ch(c))));
  marks.sort((a, b) => (swaps(ch(a), ch(b)) ? 1 : swaps(ch(b), ch(a)) ? -1 : a - b));
  const classes: [number, number][] = [];
  let rank = 0;
  marks.forEach((m, i) => { if (i === 0 || swaps(ch(m), ch(marks[i - 1]))) rank++; classes.push([m, rank]); });
  classes.sort((a, b) => a[0] - b[0]);
  // Primary composites: a character NFC keeps that NFD takes apart. Its
  // pair is a character and the one composed onto it last: the NFC of
  // its decomposition without one of its characters, and that character.
  const pairs: [number, number, number][] = [];
  for (const [c, d] of decompositions) {
    if (ch(c).normalize("NFD").normalize("NFC") !== ch(c) || d.length < 2) continue;
    let found = false;
    for (let j = d.length - 1; j >= 0 && !found; j--) {
      const rest = cps(String.fromCodePoint(...d.filter((_, i) => i !== j)).normalize("NFC"));
      if (rest.length === 1 && (ch(rest[0]) + ch(d[j])).normalize("NFC") === ch(c)) { pairs.push([rest[0], d[j], c]); found = true; }
    }
    if (!found) throw new Error(`nfc: no pair composes U+${c.toString(16)}`);
  }
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const below = Math.min(...classes.map(([c]) => c), ...pairs.map(([, s]) => s), all.find((c) => ch(c).normalize("NFC") !== ch(c))!);
  return { unicode: process.versions.unicode ?? "", below, decompositions, classes, pairs };
}

const maps = new WeakMap<SavedNfc, { dec: Map<number, number[]>; cls: Map<number, number>; pair: Map<number, number> }>();
const mapsOf = (t: SavedNfc) => {
  let m = maps.get(t);
  if (!m) maps.set(t, (m = { dec: new Map(t.decompositions), cls: new Map(t.classes), pair: new Map(t.pairs.map(([a, b, c]) => [a * 0x200000 + b, c])) }));
  return m;
};

// NFC by the tables, as the cases module does it.
export function nfcBy(t: SavedNfc, text: string): string {
  const cs = cps(text);
  if (cs.every((c) => c < t.below)) return text;
  const { dec, cls, pair } = mapsOf(t);
  const out: number[] = [];
  for (const c of cs) {
    if (isHangul(c)) {
      const s = c - HANGUL_S;
      out.push(HANGUL_L + Math.floor(s / (HANGUL_VS * HANGUL_TS)), HANGUL_V + Math.floor((s % (HANGUL_VS * HANGUL_TS)) / HANGUL_TS));
      if (s % HANGUL_TS) out.push(HANGUL_T + (s % HANGUL_TS));
    } else out.push(...(dec.get(c) ?? [c]));
  }
  const ccc = (c: number) => cls.get(c) ?? 0;
  // Each mark moved back past the marks of a higher class before it.
  for (let i = 1; i < out.length; i++) {
    const c = out[i], k = ccc(c);
    if (!k) continue;
    let j = i;
    while (j > 0 && ccc(out[j - 1]) > k) { out[j] = out[j - 1]; j--; }
    out[j] = c;
  }
  const composed = (a: number, b: number): number | undefined => {
    if (a >= HANGUL_L && a < HANGUL_L + 19 && b >= HANGUL_V && b < HANGUL_V + HANGUL_VS) return HANGUL_S + ((a - HANGUL_L) * HANGUL_VS + (b - HANGUL_V)) * HANGUL_TS;
    if (isHangul(a) && (a - HANGUL_S) % HANGUL_TS === 0 && b > HANGUL_T && b < HANGUL_T + HANGUL_TS) return a + (b - HANGUL_T);
    return pair.get(a * 0x200000 + b);
  };
  // The last starter, the characters after it not composed, and the
  // last one's class.
  const res: number[] = [];
  let starter = -1, after: number[] = [], last = 0;
  for (const c of out) {
    const k = ccc(c);
    const p = starter >= 0 && (after.length === 0 || last < k) ? composed(starter, c) : undefined;
    if (p !== undefined) { starter = p; continue; }
    if (k === 0) { if (starter >= 0) res.push(starter); res.push(...after); starter = c; after = []; last = 0; }
    else { after.push(c); last = k; }
  }
  if (starter >= 0) res.push(starter);
  res.push(...after);
  return String.fromCodePoint(...res);
}
