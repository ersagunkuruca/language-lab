// Small questions passes ask of an expression, and small ones they make,
// one copy each (I9037).

import { kids, type LType, type RType, type SExpr } from "./scalar.ts";

export const size = (e: SExpr): number => 1 + kids(e).reduce((n, k) => n + size(k), 0);
export const isLocal = (e: SExpr | undefined, i: number): boolean => e?.k === "local" && e.i === i;
// Somewhere in e: a node p holds of, local i read, function g called.
export const found = (e: SExpr, p: (e: SExpr) => boolean): boolean => p(e) || kids(e).some((k) => found(k, p));
export const reads = (e: SExpr, i: number): boolean => isLocal(e, i) || kids(e).some((x) => reads(x, i));
export const calls = (e: SExpr, g: number): boolean => (e.k === "call" && e.fn === g) || kids(e).some((k) => calls(k, g));
// The type a path of fields into a t leads to.
export const typeAt = (t: LType, path: number[]): LType => path.reduce<LType>((x, i) => (x as RType).fields[i].t, t);

export const op = (o: string, ...args: SExpr[]): SExpr => ({ k: "op", op: o as never, args });
export const iff = (cond: SExpr, then: SExpr, otherwise: SExpr, t: LType): SExpr => ({ k: "if", cond, then, else: otherwise, t });
export const let_ = (i: number, value: SExpr, body: SExpr): SExpr => ({ k: "let", i, value, body });
