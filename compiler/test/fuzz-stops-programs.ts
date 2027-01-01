// Programs in which work that must not be done, or must be, can be told
// apart (I3023): a hazard (work that stops the program, uses an overflow,
// has no answer, aborts, runs on fuel or prints) in a place a pass might
// move it out of, drop it from, repeat it in or join it with other work (a
// loop of no items, a branch not taken, a value never read, an input never
// used, a function never called, a list only counted). See fuzz-stops.test.ts.

export type Case = { text: string; kind: string };
export const HELPERS: [string, string[], string][] = [
  ["zero", ["ws"], "length(join all(ws, \"\")) * 0"],
  ["told", ["n"], "if n = 0 then stop with(\"none here\") else n"],
  ["compared", ["y"], "a = y * y; if a < 1.0 then 1 else 2"],
  ["shown", ["y"], "length(show(y * y))"],
  ["over", ["y"], "whole of(divided or(1.0, y * y, 2.0) * 4.0)"],
  ["keyed", ["y"], "map size(put(empty map, y * y, 1))"],
  ["deep told", ["n", "k"], "if k < 1 then told(n) else 0 + deep told(n, k - 1)"],
  ["missing", ["n"], "quotient(6, n)"],
  ["refused", ["n"], "if n = 0 then abort(\"no\") else n"],
  ["refused each", ["n"], "if n < 0 then n else abort(join all(copies(n + 1, \"o\"), \"\"))"],
  ["tallied", ["xs"], "fold xs\n  nil → empty map\n  cons(x, more) with counts → update at(counts, refused each(x), 0, (c) => c + 1)"],
  ["walked out", ["xs", "sofar"], "match xs\n  nil → sofar\n  cons(x, more) → walked out(more, aloud(x + 50) + sofar)"],
  ["there", ["o", "n"], "if n < 1 then (match o\n  none → 0\n  some(x) → 1) else there(o, n - 1)"],
  ["carried", ["y", "n"], "a = y * y; k = there(some(a), n); if a < 1.0 then k else k + 1"],
  ["aloud", ["n"], "print(\"say \" ++ show(n)); n"],
  ["steps", ["n"], "if n = 0 then 0 else 1 + steps(n - 1)"],
  ["tried", ["n"], "first((v = steps(n); if v > n then v else fail()), else 5)"],
  ["idle", ["i", "n", "u"], "if i < n then idle(i + 1, n, u) else i"],
  ["every", ["xs", "k"], "match xs\n  nil → 1 = 1\n  cons(x, more) → every(more, k) and x < k"],
  ["paired", ["i", "p", "k"], "if i < 1 then p.first else paired(i - 1, (p.first + 1, p.second + k), k)"],
  ["grown", ["i", "x", "y"], "if i < 1 then (if x < 1.0 then 1 else 2) else grown(i - 1, x * y, y)"],
  ["second of", ["a", "b"], "b"],
  ["still", ["xs", "y"], "fold xs\n  nil → 1 = 1\n  cons(x, more) with b → (k = if as float64(2 - x) * y * y < 1.0 then 1 else 2; b and x < k)"],
  ["filled", ["xs", "from"], "fold xs\n  nil → from\n  cons(x, more) with s → replace in array(s, 0, x)"],
  ["either", ["c", "a", "b"], "if c then a else b"],
  ["ask when", ["c", "f"], "if c then f(1) else 7"],
  ["counted", ["i", "n", "t"], "if i < n then counted(i + 1, n, t + i) else t"],
  ["added up", ["xs", "k"], "match xs\n  nil → 0\n  cons(x, more) → x + k + added up(more, k)"],
  ["halved", ["lo", "hi", "k"], "if hi - lo < 2 then lo + k else (mid = shifted down(lo + hi, 1); halved(lo, mid, k) + halved(mid, hi, k))"],
];
export const HAZARDS: Record<string, (on: boolean) => string[]> = {
  stop: (on) => { const n = on ? "z" : "(z + 3)"; return [`told(${n})`, on ? "told(0)" : "told(4)", `deep told(${n}, z + 2)`, `(if ${n} = 0 then stop with("here") else 4)`]; },
  overflow: (on) => { const y = on ? "y" : "w"; return [`compared(${y})`, `shown(${on ? "1.0e200" : "1.5"})`, `shown(${y})`, `over(${y})`, `keyed(${y})`, `grown(3, ${y}, ${y})`, `carried(${y}, z + 2)`, `(if ${y} * ${y} < 1.0 then 3 else 4)`]; },
  missing: (on) => { const n = on ? "z" : "(z + 2)"; return [`missing(${n})`, `quotient(7, ${n})`, `first(missing(${n}), else missing(${n}))`, ...(on ? ["fail()"] : ["6"])]; },
  abort: (on) => [`refused(${on ? "z" : "(z + 3)"})`, ...(on ? ["refused each($)", "map size(tallied(range(z + 3)))", "map size(tallied(range(z + 3000)))"] : [])],
  print: () => ["aloud(z + 3)", "aloud(z + 4)", "aloud(4)", "aloud($)", "walked out(map(range(z + 3), (w) => aloud(w)), 0)", "walked out(flat map(range(z + 3), (w) => [w, aloud(w)]), 0)"],
  fuel: () => ["steps(z + 3)", "steps(z + 1)", "tried(z + 2)"],
};
// A place whose work is done under a Choice, where the checker takes no print.
const CHOICE = /\b(first|keep|all|inverse)\(/;
// Places for `h`, an Int's text; `s` another one's, safe. `r` is a list.
const PLACES: ((h: string, s: string, v: string, r: string) => string)[] = [
  (h, s, v, r) => `sum(map(${r}, (${v}) => ${v} + ${h}))`,
  (h, s, v, r) => `sum(map(${r}, (${v}) => (if ${v} < 1 then ${s} else ${h} + ${v})))`,
  (h, s, v, r) => `length(map(${r}, (${v}) => ${h}))`,
  (h, s, v, r) => `length(keep(${r}, (${v}) => ${v} < ${h}))`,
  (h, s, v, r) => `sum(map(map(${r}, (${v}) => ${h}), (q${v}) => ${s}))`,
  (h, s, v, r) => `sum(map(map(${r}, (${v}) => ${v} + 1), (q${v}) => q${v} + ${h}))`,
  (h, s, v, r) => `length(flatten(map(${r}, (${v}) => [${v}, ${h}])))`,
  (h, s, v, r) => `length(join all(map(${r}, (${v}) => show(${h})), ","))`,
  (h, s, v, r) => `array length(array of(map(${r}, (${v}) => ${h} + ${v})))`,
  (h, s, v, r) => `(${v}a = array of(map(${r}, (${v}) => ${h} + ${v})); first(item at(${v}a, 0), else ${s}))`,
  (h, s, v, r) => `length(zipped(map(${r}, (${v}) => ${h}), ${r}))`,
  (h, s, v, r) => `added up(${r}, ${h})`,
  (h, s, v, r) => `length(sort(map(${r}, (${v}) => ${h} - ${v})))`,
  (h, s, v, r) => `(if any pass(${r}, (${v}) => ${v} + ${h} = 1) then 1 else ${s})`,
  (h, s, v, r) => `(if length(${r}) = 0 then ${s} else ${h})`,
  (h, s) => `(if z = 0 then ${s} else ${h})`,
  (h, s) => `(if z = 0 then ${h} else ${s})`,
  (h, s, v) => `(${v} = ${h}; ${s})`,
  (h, s, v) => `(${v} = ${h}; if z = 0 then ${s} else ${v})`,
  (h, s, v) => `(${v} = ${h}; if z = 1 then ${s} else ${v} + ${v})`,
  (h, s) => `second of(${h}, ${s})`,
  (h, s) => `either(z = 0, ${s}, ${h})`,
  (h, s) => `(${h}, ${s}).second`,
  (h, s) => `item at([${s}, ${h}], 0, 1)`,
  (h, s) => `length([${h}, ${s}])`,
  (h, s) => `(if z = 0 or ${h} = 1 then ${s} else 2)`,
  (h, s) => `(if z = 1 and ${h} = 1 then 2 else ${s})`,
  (h, s, v) => `ask when(z = 1, (${v}) => ${v} + ${h})`,
  (h, s, v) => `ask when(z = 0, (${v}) => ${v} + ${h})`,
  (h) => `(${h} + ${h})`,
  (h, s) => `(if z = 0 then ${h} + 1 else ${h} + 2) + ${s}`,
  (h, s) => `first(value at(put(empty map, 1, ${s}), 1), else ${h})`,
  (h, s) => `map size(put(put(empty map, 1, ${h}), 1, ${s}))`,
  (h, s, v, r) => `counted(0, length(${r}), ${h})`,
  (h, s, v) => `first((${v} = ${h}; fail()), else ${s})`,
  (h, s, v, r) => `length(all(() => { ${v} = one of(${r}); ${v} + ${h} }))`,
  (h, s, v, r) => `first((${v} = one of(${r}); if ${v} = 1 then ${v} + ${h} else fail()), else ${s})`,
  (h, s, v, r) => `halved(z, length(${r}) + 1, ${h})`,
  (h, s) => `(if ${h} < ${s} then ${s} else ${s})`,
  (h, s) => `(${h} * 0 + ${s})`,
  (h, s, v) => `first(inverse((${v}) => ${v} + ${h}, 9), else ${s})`,
  (h, s, v) => `first(inverse((${v}) => if ${v} < 3 then ${v} + ${s} else ${v} + ${h}, 7), else 1)`,
  (h, s, v) => `first(inverse((${v}) => (${v} + ${h}, 5).second + ${v}, 9), else ${s})`,
  (h, s) => `with state(${s}, () => { put state(get state() + ${h}); 5 }).second`,
  (h, s) => `with state(0, () => (put state(get state() + ${h}); ${s})).second`,
  (h, s, v, r) => `with state(0, () => sum(map(${r}, (${v}) => (put state(get state() + ${h}); ${v})))).second`,
  (h, s, v, r) => `length(take(map(${r}, (${v}) => ${v} + ${h}), ${s} - ${s}))`,
  (h, s, v, r) => `length(drop(map(${r}, (${v}) => ${v} + ${h}), 1))`,
  (h, s) => `(p = (${h}, ${s}); if z = 0 then p.second else p.first)`,
  (h, s, v) => `(${v} = (q) => q + ${h}; ${s})`,
  (h, s, v) => `(${v} = (q) => q + ${h}; ${v}(1) + ${v}(2))`,
  (h, s) => `length(copies(z, ${h}))`,
  (h, s, v, r) => `(if all pass(${r}, (${v}) => ${v} < 0 and ${v} + ${h} = 2) then 1 else ${s})`,
  (h, s, v, r) => `sum(map(zipped(${r}, range(z)), (${v}) => ${v}.first + ${h}))`,
  (h, s, v, r) => `sum(sort by(${r}, (${v}) => ${v} + ${h}))`,
  (h, s, v, r) => `length(show(map(${r}, (${v}) => (${v}, ${h}))))`,
  (h, s, v) => `(${v} = array of(range(z + 4)); first(item at(${v}, ${h}), else ${s}))`,
  (h, s, v) => `array length(replace in array(array of(range(z + 4)), 0, ${h}))`,
  (h, s, v, r) => `first(value of(first where(${r}, (${v}) => ${v} = 0 or ${v} + ${h} = 2)), else ${s})`,
  (h, s, v, r) => `set size(as set(map(${r}, (${v}) => ${v} + ${h})))`,
  (h, s, v, r) => `first(largest item(as set(map(${r}, (${v}) => ${v} + ${h}))), else ${s})`,
  (h, s) => `length("a" ++ show(${h}))`,
  (h, s) => `(if show(${h}) = "4" then 1 else ${s})`,
  (h, s, v, r) => `idle(0, length(${r}), ${h})`,
  (h, s, v, r) => `(if every(${r}, ${h}) then ${s} else 2)`,
  (h, s, v, r) => `paired(length(${r}), (${s}, 1), ${h})`,
  (h, s, v) => `paired(z, (${s}, ${h}), 1)`,
  (h, s, v, r) => `item at(sort by(${r}, (${v}) => ${v} + ${h}), 0, ${s})`,
  (h, s, v, r) => `item at(${r}, 0, ${h})`,
  (h, s) => `(if still(range(z + 3), y) then ${h} else ${s})`,
  (h, s, v, r) => `array length(filled(${r}, replace in array(array of(range(z + 4)), 1, ${h})))`,
  (h, s) => `(if z = 1 then ${h} else if z = 2 then ${h} + 1 else ${s})`,
  (h, s, v, r) => `sum(map(${r}, (${v}) => if ${v} = 7 then ${h} else if ${v} = 8 then ${h} + 1 else ${v}))`,
  (h, s, v, r) => `sum(map(numbered(${r}), (${v}) => if ${v}.first = 7 then ${h} else ${v}.second))`,
  (h, s, v, r) => `sum(map(numbered(${r}), (${v}) => if ${v}.first = ${h} then ${s} else ${v}.second))`,
  (h, s, v) => `length(map(characters(show(z)), (${v}) => ${h}))`,
  (h, s) => `(if z = 0 then (${s}, ${h}) else (${h}, ${s})).first`,
  (h, s, v, r) => `sum(map(zipped(map(${r}, (${v}) => ${v} + ${h}), map(${r}, (q${v}) => q${v} + ${s})), (p${v}) => p${v}.second))`,
  (h, s, v, r) => `length(flat map(${r}, (${v}) => map(range(z), (q${v}) => q${v} + ${h})))`,
];
// Actions side by side, which no target compiles in a program that searches
// too: every fourth seed's program has them, and no search.
const SIDES: typeof PLACES = [
  (h, s) => `length(together([() => ${h}, () => ${s}]))`,
  (h, s, v, r) => `sum(together(map(${r}, (${v}) => () => ${v} + ${h})))`,
];
// A place with h in it, `$` in h the place's item where it has one (an Int),
// else z: items that print or abort alike don't tell in which order they ran.
const put = (p: (typeof PLACES)[number], h: string, s: string, v: string, r: string): string => {
  const text = p("@", s, v, r), item = `(${v}) => `;
  const own = /numbered\(|characters\(|zipped\([^@]*\), \(/.test(text) ? -1 : text.indexOf(item);
  let depth = 0, end = text.length;
  for (let i = own < 0 ? end : own + item.length; i < end; i++) if (text[i] === "(" || text[i] === "[") depth++; else if (/[)\],]/.test(text[i]) && (text[i] === "," ? !depth : --depth < 0)) end = i;
  return text.replace(/@/g, (_, i: number) => h.replaceAll("$", own >= 0 && i > own && i < end ? v : "z"));
};
// What the case's own kind needs around it.
const ended = (kind: string, h: string) => kind === "missing" ? `first(${h}, else 0 - 9)` : kind === "abort" ? `length(show(attempt(() => ${h})))` : kind === "fuel" ? `length(show(map(range(24), (k) => first(with fuel(as float64(k), () => ${h}), else 0 - 9))))` : h;
const quietPlaces = PLACES.filter((p) => !CHOICE.test(p("h", "s", "v", "r")));
// Every place with each of the first `n` hazards of each kind, no place in a
// place: the `seed`th `count` of them, or none when there are no more.
export function everyCase(seed: number, count: number, n: number, kinds: string[] = Object.keys(HAZARDS)): Case[] {
  const all = kinds.flatMap((kind) => HAZARDS[kind](true).slice(0, n).flatMap((h, hi) =>
    (kind === "print" ? quietPlaces : PLACES).map((p, pi) => ({ kind, text: ended(kind, put(p, h, "5", "v0", (hi + pi) % 2 ? "range(z)" : "range(z + 3)")) }))));
  return all.slice((seed - 1) * count, seed * count);
}
// The program's cases: each a hazard in a place, or in a place in a place.
export function stopCases(seed: number, count: number, kinds: string[] = seed % 4 ? Object.keys(HAZARDS) : ["stop", "overflow", "abort"]): Case[] {
  let a = (seed * 7919 + 17) >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const quiet = quietPlaces, all = seed % 4 ? PLACES : [...SIDES, ...quiet, ...SIDES];
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)], out: Case[] = [];
  let at = Math.floor(rnd() * all.length);
  for (let i = 0; i < count; i++) {
    const kind = kinds[i % kinds.length], deep = 1 + Math.floor(rnd() * 3);
    let h = pick(HAZARDS[kind](rnd() < 0.8));
    for (let d = 0; d < deep; d++) {
      const safe = pick(["5", "(z + 9)", "length(ws)", ...(rnd() < 0.3 ? HAZARDS[kind](false) : []),
        // Another stop, to see which comes first.
        ...((kind === "stop" || kind === "overflow") && rnd() < 0.3 ? [...HAZARDS.stop(true), ...HAZARDS.overflow(true)] : [])]);
      const places = kind === "print" ? quiet : all;
      h = put(places[d ? Math.floor(rnd() * places.length) : at++ % places.length], h, safe, `v${d}`, pick(["range(z)", "range(z + 3)", "range(z)", "[z, 4]", "tail of(z)", ...(rnd() < 0.15 ? ["range(z + 3000)"] : [])]));
    }
    const text = ended(kind, h).replaceAll("$", "z");
    out.push({ text, kind });
  }
  return out;
}
HELPERS.push(["tail of", ["n"], "if n = 0 then [] else [n, 2]"]);
