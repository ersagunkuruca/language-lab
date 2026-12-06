// What a program's roots reach: their definitions, every type, the
// builtins, and what is found by type rather than by a reference (the
// implementations at the types reached, an interface's ways, the Shown and
// Ordered implementations show and compare go through). The compiler
// lowers only this (core-js.ts lowerCore), and the evaluator runs a main
// on it (run.ts runProgram, L265), so neither types library bodies the
// program never reaches.

import { dependenciesOfAll, nodesOfKind, nodesWhere, subtreeKept, targetsUnder, type Code, type Id, type Node } from "../model.ts";
import type { Info } from "./infer.ts";
import type { Type } from "./types.ts";
import { implementationsOf, shownImplementations } from "./std-values.ts";
import { interfaceOps, waysIn } from "./ways.ts";
import { COMPARE, ORDERED, SHOW_ANY } from "./std-ids.ts";
import { LIBRARY, RATIONAL_TYPE } from "./library.ts";

// A number written with a fraction part and no type.
const plainFraction = (n: Node) => n.kind === "lit" && n.of === undefined && typeof n.value === "number" && !Number.isInteger(n.value);

// What the roots reach (reachedWithShows), and the implementations at the
// types that reaches: arith.ts, Shown and Ordered find those by type, not
// by a reference, so they're added until nothing more is reached.
export function reachedImplementing(code: Code, roots: Id[], info: Info): Code {
  // Each with the types it is at: an Embedding's are its two (int in
  // float64), kept by the interface's own type around them.
  const impls = [...(info.implementations ?? [])].map(([key, d]) => {
    const iface = key.slice(0, key.indexOf("|")), rest = key.slice(iface.length + 1);
    const ts = rest.startsWith("@") ? [rest.slice(1)] : [...rest.matchAll(/"t":"con","id":"([^"]+)"/g)].map((m) => m[1]).filter((t) => t !== iface);
    return [ts, d] as const;
  });
  // The types the roots use: what they refer to, types included (model.ts
  // dependencies); the builtin ones (Float64, Int, Text) always.
  const used = new Set<Id>(), more: Id[] = [], kept = new Set<Id>();
  // (What is used was walked: each root's walk stops there, L266.)
  const use = (r: Id) => { if (used.has(r)) return; used.add(r); dependenciesOfAll(code, [r], used); };
  roots.forEach(use);
  // A decimal nothing settles is a Rational (arith.ts, L299), which no
  // reference says: Rational is used where a definition reached leaves one
  // open, in its type or inside it. (Inside is asked of the program's own only: the
  // library's are settled or in a type, and asking would type bodies a
  // program never reaches.)
  if (code.nodes[RATIONAL_TYPE] && !used.has(RATIONAL_TYPE)) {
    const fractional = info.subst?.decimal;
    const inType = (d: Id) => !!fractional && !!info.schemes.get(d)?.vars.some((v) => fractional.has(v));
    const open = new Set(nodesWhere(code, "plain fraction", plainFraction, ["lit"]).filter((id) => { if (id in LIBRARY.code.nodes) return false; const t = info.typeOf.get(id); return !!t && info.subst?.resolve(t).t === "var"; }));
    const inside = (d: Id) => open.size > 0 && !(d in LIBRARY.code.nodes) && code.nodes[d]?.kind === "def" && subtreeKept(code, d).some((id) => open.has(id));
    if ([...roots, ...used].some((d) => inType(d) || inside(d))) use(RATIONAL_TYPE);
  }
  // The ways of a kept implementation's interface too (WAYS.md): arith.ts
  // puts one in for a field the implementation leaves `by its ways`, so it
  // is reached by no reference (examples/impact's `first touch by
  // advancing`, L120c).
  const ops = interfaceOps(code), ways = waysIn(code, ops);
  const ifaceOf = new Map(impls.map(([, d]) => [d, [...(info.implementations ?? [])].find(([, x]) => x === d)![0].split("|")[0]]));
  // A builtin type (Algebraic, Complex) no reference says: used where a
  // definition reached has it in its type (I431: as algebraic's answer, so
  // · of two of them needs Algebraic's Arithmetic).
  const seen = new Set<Id>();
  const typed = (t: Type): void => { if (t.t === "con") { if (t.id.startsWith("std.")) used.add(t.id); t.args.forEach(typed); } else if (t.t === "fn") { t.params.forEach(typed); typed(t.ret); } };
  const builtinTypes = () => { for (const d of used) if (!seen.has(d)) { seen.add(d); const sc = info.schemes.get(d); if (sc) typed(sc.type); } };
  for (let grew = true; grew;) {
    grew = false;
    builtinTypes();
    for (const [ts, d] of impls) if (!kept.has(d) && ts.every((t) => used.has(t) || t.startsWith("type."))) { kept.add(d); more.push(d); use(d); grew = true; }
    const ifaces = new Set([...kept].map((d) => ifaceOf.get(d)));
    for (const [field, ws] of ways) if (ifaces.has(ops.get(field))) for (const w of ws) if (!used.has(w.def)) { more.push(w.def); use(w.def); grew = true; }
  }
  return reachedWithShows(code, [...roots, ...more], info);
}

// The definitions the roots reach, every type, and the builtins: what
// the scalar profile and compile (C67) stage and check again (C90).
// The same, and the Shown implementations `show any` shows through when
// what the roots reach shows a value (L205, C148). `own`: only those of
// types not in std (the scalar lowering shows std's own way).
export function reachedWithShows(code: Code, roots: Id[], info: Info, own = false): Code {
  const reached = reachedFrom(code, roots);
  const showns = [...shownImplementations(info)].flatMap(([t, d]) => (own && t.startsWith("std.") ? [] : [d]));
  // (Read from each definition's targets, kept as long as it is: the
  // reached program's own index of kinds would walk all of it again.)
  const refers = (b: Id) => reached.defs.some((d) => targetsUnder(code, d).includes(b));
  const shows = showns.length && refers(SHOW_ANY);
  // And the Ordered implementations a compare orders through (L204h).
  const ordereds = [...implementationsOf(info, ORDERED)].flatMap(([t, d]) => (own && t.startsWith("std.") ? [] : [d]));
  const compares = ordereds.length && refers(COMPARE);
  return shows || compares ? reachedFrom(code, [...roots, ...(shows ? showns : []), ...(compares ? ordereds : [])]) : reached;
}
// Asked again of the same program and roots by the passes before lowering
// (table-text.ts, reachedImplementing, scalar.ts), each a walk of the
// library (L266: 0.34 s of machine's lowering); a program's builtins found
// once.
const reachedKept = new WeakMap<Code, Map<string, Code>>();
const builtinsKept = new WeakMap<object, Code["nodes"]>();
export function reachedFrom(code: Code, roots: Id[]): Code {
  const key = roots.join(",");
  let kept = reachedKept.get(code);
  if (!kept) reachedKept.set(code, (kept = new Map()));
  let out = kept.get(key);
  if (!out) kept.set(key, (out = reachOf(code, roots)));
  return out;
}
function reachOf(code: Code, roots: Id[]): Code {
  const reach = new Set<Id>();
  for (const r of roots) reach.add(r);
  for (const d of dependenciesOfAll(code, roots)) reach.add(d);
  const isType = (d: Id) => { const n = code.nodes[d]; return n?.kind === "def" && !!n.body && code.nodes[n.body]?.kind === "typedef"; };
  const defs = code.defs.filter((d) => reach.has(d) || isType(d));
  if (defs.length === code.defs.length) return code;
  let builtins = builtinsKept.get(code.nodes);
  if (!builtins) {
    builtins = {};
    for (const n of nodesOfKind(code, "builtin")) builtins[n.id] = n;
    builtinsKept.set(code.nodes, builtins);
  }
  const nodes: Code["nodes"] = { ...builtins };
  for (const d of defs) for (const id of subtreeKept(code, d)) nodes[id] = code.nodes[id];
  return { nodes, defs };
}
