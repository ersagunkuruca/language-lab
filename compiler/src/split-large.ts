// A function too large for V8 to optimise, as several (I3014, compiled
// JavaScript). V8 leaves a function of more than 60 KB of bytecode to its
// slower tiers for good (--max-optimized-bytecode-size). `json read` met
// that: it is `json spelled` run backwards, so the loop over a text's
// characters holds the tree of every escape there is, a hundred of them,
// and was one function of 370 KB, though nearly every character takes its
// other branch.
//
// So a function past LARGE has branches taken out into functions of their
// own, from the innermost out: each time what is left of a branch comes to
// PIECE, it becomes one, given the locals it reads (lambda lifting,
// Johnsson 1985, as split-deep.ts does before the types are lowered). What
// runs is the same, in the same order.

import { plain, reached } from "./inline-small.ts";
import { found } from "./sexpr.ts";
import { fails, kids, mapKids, mapLocals, type CoreIR, type LType, type SExpr, type SFunc } from "./scalar.ts";

// Nodes of the lowered code, some four bytes of bytecode or fifteen
// characters of JavaScript each. The largest function of any program timed
// in GAPS.md but json read's has about 1,500.
export const LARGE = 4000, PIECE = 400;
// TERS_SPLIT_LARGE=n: the largest left whole, pieces a tenth of it. Random
// programs are small, so half of fuzz-loops-seeds.ts's mixed ones ask for it.
const limit = () => (typeof process !== "undefined" && Number(process.env?.TERS_SPLIT_LARGE)) || LARGE;

export function splitLarge(ir: CoreIR): number {
  const most = limit(), piece = most * (PIECE / LARGE), sizes = new Map<SExpr, number>();
  const size = (e: SExpr): number => { let n = sizes.get(e); if (n === undefined) sizes.set(e, (n = 1 + kids(e).reduce((m, k) => m + size(k), 0))); return n; };
  const large = ir.funcs.flatMap((f, i) => (size(f.body) > most ? [i] : []));
  if (!large.length) return 0;
  const reach = reached(ir);
  // A runtime function core-js.ts makes alone isn't known to the table.
  const mayFail = (e: SExpr) => { try { return fails(e, ir.funcs); } catch { return true; } };
  let made = 0;
  for (const fi of large) {
    const f = ir.funcs[fi];
    let count = 0;
    // A branch of type t, its value used by what is around it, taken out.
    const cut = (e: SExpr, t: LType): SExpr => {
      if (!plain(e, true) || mayFail(e) || found(e, (x) => (x.k === "call" && (x.fn === fi || !!reach[x.fn]?.has(fi))) || x.k === "closure" || (x.k === "rt" && x.fn.startsWith("parts.")))) return e;
      const free = freeLocals(e), at = new Map(free.map((i, j) => [i, j]));
      const locals = free.map((i) => f.locals[i]);
      const body = mapLocals(e, (i) => { let j = at.get(i); if (j === undefined) at.set(i, (j = locals.push(f.locals[i]) - 1)); return j; });
      const g: SFunc = { def: f.def, name: `${f.name}, part ${++count}`, params: locals.slice(0, free.length), result: t, locals, body, spends: false, budgeted: false, inner: true };
      made++;
      return { k: "call", fn: ir.funcs.push(g) - 1, args: free.map((i): SExpr => ({ k: "local", i })), tail: false };
    };
    // `last`: e's answer is f's, so a branch of it may go round again.
    const go = (e: SExpr, last: boolean): SExpr => {
      const arm = (x: SExpr, t: LType): SExpr => { const r = go(x, last); return !last && size(r) >= piece ? cut(r, t) : r; };
      switch (e.k) {
        case "let": return { ...e, value: go(e.value, false), body: go(e.body, last) };
        case "if": return { ...e, cond: go(e.cond, false), then: arm(e.then, e.t), else: arm(e.else, e.t) };
        case "case": return { ...e, scrut: go(e.scrut, false), arms: e.arms.map((a) => a && arm(a, e.result)) };
        default: return mapKids(e, (k) => go(k, false));
      }
    };
    f.body = go(f.body, true);
  }
  return made;
}

// The locals e reads that nothing in it sets.
function freeLocals(e: SExpr): number[] {
  const out = new Set<number>();
  const go = (e: SExpr, set: ReadonlySet<number>): void => {
    switch (e.k) {
      case "local": if (!set.has(e.i)) out.add(e.i); return;
      case "let": go(e.value, set); return go(e.body, new Set(set).add(e.i));
      case "case": { go(e.scrut, set); const s = new Set(set).add(e.s); for (const a of e.arms) if (a) go(a, s); return; }
      case "make": case "new": if (e.into !== undefined && !set.has(e.into)) out.add(e.into); break;
      case "apply": set = new Set(set).add(e.tmp); break;
      case "list": set = new Set(set).add(e.item).add(e.acc); break;
      case "attempt": go(e.body, set); go(e.ok, new Set(set).add(e.res)); return go(e.otherwise, set);
    }
    for (const k of kids(e)) go(k, set);
  };
  go(e, new Set());
  return [...out];
}
