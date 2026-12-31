// A List made and at once unmade is not made (I1613). `bytes of(items of
// array(a))`, where the program's Lists are trees, went through three:
// the array's items as a list, that list as a tree, the tree's items as a
// list again, and an array of them, which is a.
//
// Two rewrites, for each target, before written-arrays.ts drops an
// `array of` its own items:
// - the items of a tree made from a list are that list: list-tree.ts's
//   `items of list tree` of its `list tree of list`;
// - a function that takes a list only to make an array of it is called
//   with the array where the caller has it: a copy of the function whose
//   input is the array. A worker and its wrapper (Gill and Hutton, "The
//   worker/wrapper transformation", 2009), as call-parts.ts does for
//   records.
//
// Neither changes an answer: both sides of each are the same list, and the
// functions left out finish and can't fail. Who holds the array is settled
// later (owned-arrays.ts), so one kept elsewhere is never written in place.

import { isArray, kids, mapKids, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";
import { PRELUDE_DEFS, typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";

type Call = SExpr & { k: "call" };
const arrayRt = (e: SExpr, fn: "of" | "items"): number | null => {
  const m = e.k === "rt" && e.args.length === 1 ? /^array\.(of|items)\.a(\d+)$/.exec(e.fn) : null;
  return m && m[1] === fn ? Number(m[2]) : null;
};

export function roundTrips(ir: Pick<CoreIR, "funcs" | "arrays">): void {
  const { funcs } = ir;
  const named = (name: string) => new Set(funcs.flatMap((f, i) => (typedOriginalOf(f.def) === PRELUDE_DEFS[name] && !f.inner && !f.budgeted && !f.multi && f.params.length === 1 ? [i] : [])));
  const stores = named("list tree of list"), lists = named("items of list tree");
  if (stores.size && lists.size) {
    const go = (e: SExpr): SExpr => {
      const x = mapKids(e, go), t = x.k === "call" && lists.has(x.fn) && !x.cps ? x.args[0] : null;
      return t?.k === "call" && stores.has(t.fn) && !t.cps && funcs[t.fn].params[0] === funcs[(x as Call).fn].result ? t.args[0] : x;
    };
    for (const f of funcs) f.body = go(f.body);
  }

  // The inputs of f read only to make an array of kind `a`.
  const takes = (f: SFunc, self: number): Map<number, number> => {
    const out = new Map<number, number>(), not = new Set<number>();
    if (f.inner || f.budgeted || f.multi) return out;
    let again = false;
    const walk = (e: SExpr): void => {
      const a = arrayRt(e, "of"), l = a === null ? null : (e as SExpr & { k: "rt" }).args[0];
      if (a !== null && l!.k === "local") { if (l!.i < f.params.length && (out.get(l!.i) ?? a) === a) out.set(l!.i, a); else not.add(l!.i); return; }
      if (e.k === "local") not.add(e.i);
      if (e.k === "let") not.add(e.i);
      if (e.k === "call" && e.fn === self) again = true;
      kids(e).forEach(walk);
    };
    walk(f.body);
    for (const i of not) out.delete(i);
    return again ? new Map() : out;
  };
  const made = new Map<string, number>(), known = new Map<number, Map<number, number>>();
  const taking = (fn: number) => { let t = known.get(fn); if (!t) known.set(fn, t = takes(funcs[fn], fn)); return t; };
  const worker = (fn: number, given: number[]): number => {
    const key = `${fn} ${given.join(" ")}`, had = made.get(key);
    if (had !== undefined) return had;
    const f = funcs[fn], of = taking(fn), type = (t: SFunc["params"][number], i: number) => (given.includes(i) ? ir.arrays[of.get(i)!] : t);
    const put = (e: SExpr): SExpr => {
      const l = arrayRt(e, "of") === null ? null : (e as SExpr & { k: "rt" }).args[0];
      return l?.k === "local" && given.includes(l.i) ? l : mapKids(e, put);
    };
    const at = funcs.push({ ...f, name: `${f.name} given an array`, inner: true, params: f.params.map(type), locals: f.locals.map(type), body: put(f.body) }) - 1;
    made.set(key, at);
    return at;
  };
  const n = funcs.length;
  const go = (e: SExpr): SExpr => {
    const x = mapKids(e, go);
    if (x.k !== "call" || x.cps || !x.args.some((a) => arrayRt(a, "items") !== null)) return x;
    const of = taking(x.fn), given = x.args.flatMap((a, i) => { const k = arrayRt(a, "items"); return k !== null && of.get(i) === k && isArray(ir.arrays[k]) ? [i] : []; });
    if (!given.length) return x;
    return { ...x, fn: worker(x.fn, given), args: x.args.map((a, i) => (given.includes(i) ? (a as SExpr & { k: "rt" }).args[0] : a)) };
  };
  for (let i = 0; i < n; i++) funcs[i].body = go(funcs[i].body);
}
