// Bounded counting (BACKLOG L46, LANGUAGE-REVIEW-2026-10-24 §7): a
// definition that calls itself with an Int input moved one way by a
// positive literal, under a guard that compares that input with a bound
// the call keeps (a literal, or an input passed on unchanged), ends. The
// measure is the distance to the bound, a natural number that shrinks:
// `steps < 120` guarding `steps + 1`, or the otherwise of `120 < steps`,
// as raymarch's march has it. Dafny and Lean find a `decreases` measure
// from such a guard the same way.
//
// Only an Int counts. A Float64 count can stop moving (2⁵³ + 1 is 2⁵³) or
// be NaN, which every comparison calls false. A guard is read through and,
// or and not. Only a definition that calls itself directly (not a group of
// several) is read, and every one of its calls must count an input the
// same way towards the same bound or pass it on unchanged, so two calls
// can't count it towards two different bounds and ping-pong.
//
// The termination check in infer.ts and the mode check in modes.ts both
// take a counted input as one that strictly shrinks at that call.
//
// A literal written without a type (`left − 1` through the text reader)
// is some number, Float64 when nothing says (WHAT-NUMBER-MEANS.md). Given
// `isInt`, which says an input's type has settled to Int, such a literal
// counts or bounds that input as an Int literal does (I199): it is at the
// input's type.
//
// `as int(x)` is x, said to be an Int (L296, the prelude's cast): a guard,
// a bound and a step are read through it, and a literal inside it is an
// Int literal, so `k ≤ as int(0)` guarding `down(k − 1)` counts.

import type { Code, Id, Node, NodeOf } from "../model.ts";
import { isCall, isUse, useKids } from "../model.ts";
import { deep } from "../deep.ts";
import { ARITH, FALSE, INT_OPS, S, TRUE } from "./std.ts";
import { INT } from "./types.ts";
import { PRELUDE_DEFS } from "./prelude-ids.ts";

const LESS = new Set<Id>([INT_OPS.less, ARITH.less]);
const UP = new Set<Id>([INT_OPS.add, ARITH.add]);
const DOWN = new Set<Id>([INT_OPS.sub, ARITH.sub]);

type Guard = { input: number; up: boolean; bound: string };
interface SelfCall { call: Id; unchanged: Set<number>; counts: { input: number; up: boolean; bound: string }[] }

// An Int literal, or a whole number with no type when the input it meets is an Int.
const isIntLit = (n: Node | undefined, intInput: boolean) => n?.kind === "lit" && (n.of === INT || (intInput && n.of === undefined && typeof n.value === "number" && Number.isInteger(n.value)));
const isPositiveInt = (n: Node | undefined, intInput: boolean) => isIntLit(n, intInput) && Number((n as NodeOf<"lit">).value) > 0;

// Expressions and binders under a node (types and variants left out).
function kids(n: Node): Id[] {
  switch (n.kind) {
    case "call":
      if (isUse(n)) return useKids(n);
      return [n.fn, ...n.args];
    case "lambda": return [n.body];
    case "match": return [n.scrutinee, ...n.arms, ...(n.otherwise ? [n.otherwise] : [])];
    case "fold": return [n.scrutinee, ...n.arms];
    case "arm": return [n.body];
    default: return [];
  }
}

// The calls of `self` in its own body whose inputs count towards a bound,
// as `${call}:${input}`.
export function countedCalls(code: Code, self: Id, lam: NodeOf<"lambda">, isInt?: (param: Id) => boolean): Set<string> {
  const all = code.nodes, asInt = PRELUDE_DEFS["as int"];
  // What as int was given, and whether the node was inside one.
  const cast = (n: Node | undefined): Node | undefined => { if (!isCall(n) || isUse(n) || n.args.length !== 1) return undefined; const f = all[n.fn]; return f?.kind === "ref" && f.target === asInt ? all[n.args[0]] : undefined; };
  const through = (id: Id): Node | undefined => { let n = all[id]; for (let inner = cast(n); inner; inner = cast(n)) n = inner; return n; };
  const nodes = all;
  const said = (id: Id) => !!cast(all[id]);
  const inputOf = (id: Id) => { const n = through(id); if (n?.kind !== "ref") return undefined; const i = lam.params.indexOf(n.target); return i < 0 ? undefined : i; };
  const intInput = (j: number | undefined) => j !== undefined && !!isInt?.(lam.params[j]);
  // The bound an input on the other side (`other`) is compared with.
  const boundOf = (id: Id, other: number | undefined): string | null => {
    const n = through(id);
    if (isIntLit(n, said(id) || intInput(other))) return `lit ${(n as NodeOf<"lit">).value}`;
    const i = inputOf(id);
    return i === undefined ? null : `input ${i}`;
  };
  const guardsOf = (cond: Id, holds: boolean) => guards1([cond, holds]);
  const guards1 = deep(function* ([cond, holds]: [Id, boolean]): Generator<[Id, boolean], Guard[], Guard[]> {
    const n = nodes[cond];
    if (!isCall(n)) return [];
    const f = nodes[n.fn];
    if (f?.kind !== "ref") return [];
    if (f.target === S.not) return yield [n.args[0], !holds];
    // a and b true: both are; a or b false: neither is.
    if ((f.target === S.and && holds) || (f.target === S.or && !holds)) { const out: Guard[] = []; for (const a of n.args) out.push(...(yield [a, holds])); return out; }
    // ≤, > and ≥ (the library's `at most`, `more than` and `at least`,
    // each a < of its two inputs, maybe swapped, maybe negated): read as
    // that < (C303: `if n ≤ 0 then acc else dot(…, n − 1, …)`).
    const wrap = LESS.has(f.target) ? { swap: false, negated: false } : lessOf(code, f.target);
    if (!wrap) return [];
    const [a0, a1] = wrap.swap ? [n.args[1], n.args[0]] : [n.args[0], n.args[1]];
    const h = holds !== wrap.negated;
    // holds: a < b. Otherwise b ≤ a. The smaller side may count up towards
    // the larger, the larger down towards the smaller.
    const [lo, hi] = h ? [a0, a1] : [a1, a0];
    const out: Guard[] = [];
    const ilo = inputOf(lo), ihi = inputOf(hi), bh = boundOf(hi, ilo), bl = boundOf(lo, ihi);
    if (ilo !== undefined && bh !== null) out.push({ input: ilo, up: true, bound: bh });
    if (ihi !== undefined && bl !== null) out.push({ input: ihi, up: false, bound: bl });
    return out;
  });

  const calls: SelfCall[] = [];
  const guards: Guard[] = [];
  let other = false; // self used other than called: nothing is counted
  const walk = deep(function* (id: Id): Generator<Id, void, void> {
    const n = nodes[id];
    if (!n) return;
    if (n.kind === "ref" && n.target === self) { other = true; return; }
    if (isCall(n) && nodes[n.fn]?.kind === "ref" && (nodes[n.fn] as NodeOf<"ref">).target === self) {
      const call: SelfCall = { call: id, unchanged: new Set(), counts: [] };
      n.args.forEach((a, j) => {
        if (inputOf(a) === j) { call.unchanged.add(j); return; }
        const m = through(a);
        if (!isCall(m)) return;
        const op = nodes[m.fn];
        if (op?.kind !== "ref") return;
        const up = UP.has(op.target), down = DOWN.has(op.target);
        if (!up && !down) return;
        // x + c or c + x; x − c
        const [x, c] = up && inputOf(m.args[0]) === undefined ? [m.args[1], m.args[0]] : [m.args[0], m.args[1]];
        if (inputOf(x) !== j || !isPositiveInt(through(c), said(c) || intInput(j))) return;
        const g = guards.find((g) => g.input === j && g.up === up);
        if (g) call.counts.push({ input: j, up, bound: g.bound });
      });
      calls.push(call);
      yield* n.args;
      return;
    }
    if (n.kind === "match") {
      yield n.scrutinee;
      for (const a of n.arms) {
        const arm = nodes[a] as NodeOf<"arm">;
        const holds = arm.variant === TRUE ? true : arm.variant === FALSE ? false : null;
        const gs = holds === null ? [] : guardsOf(n.scrutinee, holds);
        guards.push(...gs);
        yield a;
        guards.splice(guards.length - gs.length, gs.length);
      }
      if (n.otherwise) yield n.otherwise;
      return;
    }
    yield* kids(n);
  });
  walk(lam.body);

  const out = new Set<string>();
  if (other) return out;
  const keeps = (bound: string) => bound.startsWith("lit ") || calls.every((c) => c.unchanged.has(Number(bound.slice(6))));
  for (let j = 0; j < lam.params.length; j++) {
    const counted = calls.flatMap((c) => c.counts.filter((x) => x.input === j));
    if (!counted.length) continue;
    const [first] = counted;
    const fine = keeps(first.bound) && calls.every((c) => c.unchanged.has(j) || c.counts.some((x) => x.input === j && x.up === first.up && x.bound === first.bound));
    if (fine) for (const c of calls) if (c.counts.some((x) => x.input === j)) out.add(`${c.call}:${j}`);
  }
  return out;
}

// A definition of two inputs that is their < (an Int's or the generic
// one), maybe with them swapped, maybe negated: how its call reads as a <.
function lessOf(code: Code, d: Id): { swap: boolean; negated: boolean } | null {
  const def = code.nodes[d];
  const lam = def?.kind === "def" && def.body ? code.nodes[def.body] : undefined;
  if (lam?.kind !== "lambda" || lam.params.length !== 2) return null;
  let body = code.nodes[lam.body], negated = false;
  const fnOf = (n: Node | undefined) => (isCall(n) && code.nodes[n.fn]?.kind === "ref" ? (code.nodes[n.fn] as NodeOf<"ref">).target : undefined);
  if (isCall(body) && fnOf(body) === S.not && body.args.length === 1) { negated = true; body = code.nodes[body.args[0]]; }
  if (!isCall(body) || !LESS.has(fnOf(body)!) || body.args.length !== 2) return null;
  const at = body.args.map((a) => { const r = code.nodes[a]; return r?.kind === "ref" ? lam.params.indexOf(r.target) : -1; });
  if (at[0] === 0 && at[1] === 1) return { swap: false, negated };
  if (at[0] === 1 && at[1] === 0) return { swap: true, negated };
  return null;
}
