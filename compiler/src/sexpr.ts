// Small questions passes ask of an expression, and small ones they make,
// one copy each (I9037).

import { kids, mapKids, type CoreIR, type LType, type RType, type SExpr } from "./scalar.ts";

export const size = (e: SExpr): number => 1 + kids(e).reduce((n, k) => n + size(k), 0);
export const isLocal = (e: SExpr | undefined, i: number): boolean => e?.k === "local" && e.i === i;
// Somewhere in e: a node p holds of, local i read, function g called.
export const found = (e: SExpr, p: (e: SExpr) => boolean): boolean => p(e) || kids(e).some((k) => found(k, p));
export const reads = (e: SExpr, i: number): boolean => isLocal(e, i) || kids(e).some((x) => reads(x, i));
export const calls = (e: SExpr, g: number): boolean => (e.k === "call" && e.fn === g) || kids(e).some((k) => calls(k, g));
// e with its kids replaced by f's: e itself where f gives each as it was.
// (f is asked of each kid twice where one differs.)
export const mapKept = (e: SExpr, f: (x: SExpr) => SExpr): SExpr => (kids(e).some((x) => f(x) !== x) ? mapKids(e, f) : e);
// Every function's body with some of its nodes made others, by the node:
// `to` gives what stands for it, made from it with its kids done. Nothing is
// changed in place, and what holds no such node stays the same object, so
// what is kept of an expression stands (C415). Gives what each node made
// again is now, for what is held by node (holders.ts).
export function replaceNodes(ir: CoreIR, to: Map<SExpr, (e: SExpr) => SExpr>): Map<SExpr, SExpr> {
  const moved = new Map<SExpr, SExpr>();
  if (to.size) { const go = nodesReplaced(to, moved); for (const f of ir.funcs) f.body = go(f.body); }
  return moved;
}
// The same for an expression at a time.
export function nodesReplaced(to: ReadonlyMap<SExpr, (e: SExpr) => SExpr>, moved = new Map<SExpr, SExpr>()): (e: SExpr) => SExpr {
  const done = new Map<SExpr, SExpr>();
  return function go(e: SExpr): SExpr {
    let r = done.get(e);
    if (r) return r;
    r = mapKept(e, go);
    const f = to.get(e);
    if (f) r = f(r);
    done.set(e, r);
    if (r !== e) moved.set(e, r);
    return r;
  };
}

// The type a path of fields into a t leads to.
export const typeAt = (t: LType, path: number[]): LType => path.reduce<LType>((x, i) => (x as RType).fields[i].t, t);

// (Functions, not values: scalar.ts, which this imports, reaches torn.ts,
// which makes expressions as it loads, whichever of them is loaded first.)
export function op(o: string, ...args: SExpr[]): SExpr { return { k: "op", op: o as never, args }; }
export function iff(cond: SExpr, then: SExpr, otherwise: SExpr, t: LType): SExpr { return { k: "if", cond, then, else: otherwise, t }; }
export function let_(i: number, value: SExpr, body: SExpr): SExpr { return { k: "let", i, value, body }; }
