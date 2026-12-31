// A position worked out from a loop's counts, read as a machine number
// (I3019, on C).
//
// `same run` compares two stretches of a file's bytes, `at(d, i + n)` with
// `at(d, j + n)` for each n. Its counts are int64s (untagged-ints.ts), but
// i + n was an Int again: added, asked whether it is still small, tagged,
// given to `at`, asked whether it is small, and untagged to read the array.
//
// The sum or difference of two small Ints always fits an int64: each is
// under 2^62 either way. So it is added as one (`i64.sum`), and a function
// that uses such an input only as an array's position is given a copy that
// takes it so. A position that isn't a small Int is past the end of any
// array, as is its int64. A small such function is written into the loop
// instead: given an array as an input, gcc copies the struct that holds it
// at each call it puts in place, 7% of packing text. Should the copy want the Int after all
// (`i64.whole`), it is made then, a big one where it isn't small, so a use
// this pass didn't foresee is slower, never wrong.

import { kids, mapKids, mapLocals, tidied, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";
import { placeable, reached, untail } from "./inline-small.ts";
import { size } from "./sexpr.ts";

const READ = /^array\.(at|get)\.a\d+$/;
type Rt = SExpr & { k: "rt" };
// A count as an Int, or a small Int written down: its int64.
const LIMIT = 1n << 61n;
const count = (e: SExpr): SExpr | null => (e.k === "rt" && e.fn === "i64.box" && e.args[0].k === "local" ? e.args[0] : e.k === "int" && e.v > -LIMIT && e.v < LIMIT ? { k: "rt", fn: "i64.lit", args: [e] } : null);
const sum = (e: SExpr): Rt | null => {
  if (e.k !== "rt" || (e.fn !== "int.add" && e.fn !== "int.sub") || e.args.length !== 2) return null;
  const [a, b] = e.args.map(count);
  return a && b ? { k: "rt", fn: e.fn === "int.add" ? "i64.sum" : "i64.diff", args: [a, b] } : null;
};

export function countedPositions(ir: CoreIR): number {
  let made = 0;
  const only = new Map<string, boolean>();
  // Whether input j of function f is only ever an array's position.
  const position = (f: number, j: number): boolean => {
    const key = `${f}.${j}`, was = only.get(key);
    if (was !== undefined) return was;
    only.set(key, false); // one that calls itself isn't taken
    const g = ir.funcs[f];
    let uses = 0;
    const ok = (e: SExpr): boolean => {
      if (e.k === "local") return e.i !== j;
      if (e.k === "let" && e.i === j) return false;
      return kids(e).every((x, i) => {
        if (x.k !== "local" || x.i !== j) return ok(x);
        uses++;
        return (e.k === "rt" && READ.test(e.fn) && i === 1) || (e.k === "call" && !e.cps && position(e.fn, i));
      });
    };
    const r = g.params[j] === "int" && !g.multi && !g.spends && !g.bail && ok(g.body) && uses > 0;
    only.set(key, r);
    return r;
  };
  const copies = new Map<string, number>();
  // f taking its inputs js as int64s.
  const copy = (f: number, js: number[]): number => {
    const key = `${f}:${js}`, was = copies.get(key);
    if (was !== undefined) return was;
    const g = ir.funcs[f], at = ir.funcs.length, taken = new Set(js);
    copies.set(key, at);
    const whole = (e: SExpr): e is SExpr & { k: "local" } => e.k === "local" && taken.has(e.i);
    const go = (e: SExpr): SExpr => {
      if (whole(e)) return { k: "rt", fn: "i64.whole", args: [e] };
      if (e.k !== "call") return mapKids(e, go);
      const on = e.args.flatMap((a, i) => (whole(a) ? [i] : []));
      return { ...e, ...(on.length ? { fn: copy(e.fn, on) } : {}), args: e.args.map((a) => (whole(a) ? a : go(a))) };
    };
    ir.funcs.push({ ...g, name: `${g.name} at a count`, inner: true, params: g.params.map((t, j) => (taken.has(j) ? "i64" : t)), locals: g.locals.map((t, j) => (taken.has(j) ? "i64" : t)), body: { k: "fail" } as SExpr });
    ir.funcs[at].body = go(g.body);
    return at;
  };
  // f's body where it is called, its inputs js int64s, the calls it hands
  // them to written in too. Null where it is too large or may not be moved.
  const SHORT = 24;
  const reach = reached(ir);
  const written = (into: SFunc, f: number, js: number[], args: SExpr[]): SExpr | null => {
    const g = ir.funcs[f], taken = new Set(js);
    if (size(g.body) > SHORT || !placeable(g, f, reach, (i) => ir.info.divergent.has(ir.funcs[i].def), true)) return null;
    const top = into.locals.length, whole = (e: SExpr) => e.k === "local" && taken.has(e.i - top);
    into.locals.push(...g.locals.map((t, j) => (taken.has(j) ? ("i64" as const) : t)));
    let lost = false;
    const go = (e: SExpr): SExpr => {
      if (whole(e)) return { k: "rt", fn: "i64.whole", args: [e] };
      if (e.k !== "call") return mapKids(e, go);
      const on = e.args.flatMap((a, i) => (whole(a) ? [i] : []));
      if (!on.length) return mapKids(e, go);
      const w = written(into, e.fn, on, e.args.map((a) => (whole(a) ? a : go(a))));
      if (!w) lost = true;
      return w ?? e;
    };
    const body = go(mapLocals(untail(g.body), (i) => i + top));
    if (lost) return null;
    return args.reduceRight<SExpr>((b, value, j) => ({ k: "let", i: top + j, value, body: b }), body);
  };
  const n = ir.funcs.length;
  for (let i = 0; i < n; i++) {
    const f = ir.funcs[i];
    if (!f.params.includes("i64")) continue;
    const was = made, loop: SFunc = { ...f, locals: [...f.locals] };
    const go = (e: SExpr): SExpr => {
      if (e.k === "rt" && READ.test(e.fn)) {
        const s = sum(e.args[1]);
        if (s) { made++; return { ...e, args: [go(e.args[0]), { k: "rt", fn: "i64.whole", args: [s] }] }; }
      }
      if (e.k === "call" && !e.cps) {
        const js = e.args.flatMap((a, j) => (sum(a) && position(e.fn, j) ? [j] : []));
        const given = js.length ? e.args.map((a, j) => (js.includes(j) ? sum(a)! : go(a))) : [], locals = loop.locals.length;
        const w = js.length ? written(loop, e.fn, js, given) : null;
        if (w) { made++; return w; }
        loop.locals.length = locals;
        if (js.length) { made++; return { ...e, fn: copy(e.fn, js), args: given }; }
      }
      return mapKids(e, go);
    };
    const body = go(f.body);
    if (made > was) ir.funcs[i] = tidied({ ...loop, body }, i);
  }
  return made;
}
