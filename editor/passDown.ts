// A caller's variable passed down to a hole (I4071): each definition on the
// way takes it as an input, and each call between them passes it on. Prior
// art: IntelliJ IDEA's Change Signature, which propagates a new parameter
// through the methods that call it; here it is asked for where it is needed.
import { isUse, subtree, type Call, type Code, type Id } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import type { Subst, Type } from "../ters/src/lang/types.ts";
import { addParameter } from "../ters/src/lang/toplevel.ts";
import { parentsOf } from "./selection.ts";
import * as T from "./typed.ts";

// `path`: the definitions that get the input, the hole's first. `holes`: the
// other calls of them, which can't be given it. `variables`: one, or where the
// caller's calls are in functions that each have their own of that name, all.
// `sure`: of the very type needed. Any other fits by its type alone, and only
// making the edit says whether all else still checks (a number it must be).
export type Passed = { from: Id; variables: Id[]; path: Id[]; holes: number; sure: boolean };

// Each definition's uses in the program: the definition each is in, the
// name's node, and its call, or null where it isn't a plain call (handed
// over as a function, run backwards).
type Use = { def: Id; ref: Id; at: Id | null };
type Called = { def: Id; ref: Id; at: Id };
const kept = new WeakMap<Code, Map<Id, Use[]>>();
function usesIn(code: Code, defs: Id[]): Map<Id, Use[]> {
  const was = kept.get(code);
  if (was) return was;
  const own = new Set(defs), ps = parentsOf(code), out = new Map<Id, Use[]>();
  for (const def of defs) for (const ref of subtree(code, def)) {
    const n = code.nodes[ref];
    if (n?.kind !== "ref" || !own.has(n.target)) continue;
    const up = ps.get(ref), call = up?.slot === "fn" && !isUse(code.nodes[up.parent]) ? up.parent : null;
    out.set(n.target, [...(out.get(n.target) ?? []), { def, ref, at: call }]);
  }
  kept.set(code, out);
  return out;
}
// Its calls, or null where one use isn't a call: what it takes can't change.
function callsOf(code: Code, defs: Id[], d: Id): Called[] | null {
  const us = usesIn(code, defs).get(d) ?? [];
  return us.every((u): u is Called => u.at !== null) ? us : null;
}

// The variables of its callers, and of theirs, that fit the hole: the
// nearest first.
export function fromCallers(code: Code, names: Names, info: T.Info, defs: Id[], def: Id, hole: Id): Passed[] {
  const h = info.holes.get(hole);
  if (!h || !subtree(code, def).includes(hole)) return [];
  const out: Passed[] = [];
  const unified = (s: Subst, a: Type | undefined, b: Type | undefined): Subst | null => { const t = s.trial(true); if (!a || !b) return t; try { t.unify(a, b); return t; } catch { return null; } };
  // What settling a definition's any type makes of its other callers: a key
  // of any type, passed as an Int, is an Int for all of them.
  const agreed = (d: Id, s: Subst, seen: Id[]): boolean => {
    const sc = info.schemes.get(d);
    if (!sc || seen.includes(d) || sc.vars.every((v) => s.resolve({ t: "var", v }).t === "var")) return true;
    return (usesIn(code, defs).get(d) ?? []).every((u) => { const t = unified(s, sc.type, info.typeOf.get(u.ref)); return !!t && agreed(u.def, t, [...seen, d]); });
  };
  // From the hole's definition up, each reached by the shortest way, with
  // what its types are there.
  const ways = new Map<Id, { path: Id[]; s: Subst }>([[def, { path: [], s: info.subst.trial() }]]), next = [def];
  for (let d = next.shift(); d; d = next.shift()) {
    const calls = callsOf(code, defs, d), way = ways.get(d)!;
    if (!calls) continue;
    const path = [...way.path, d];
    for (const caller of new Set(calls.map((u) => u.def))) {
      if (ways.has(caller)) continue;
      const here = calls.filter((u) => u.def === caller), s = unified(way.s, info.schemes.get(d)?.type, info.typeOf.get(here[0].ref));
      if (!s) continue;
      ways.set(caller, { path, s });
      next.push(caller);
      const fits = (b: Id) => { const t = info.typeOf.get(b) && unified(s, h.expected, info.typeOf.get(b)); return !!t && agreed(caller, t, []); };
      const same = (b: Id) => JSON.stringify(s.zonk(h.expected)) === JSON.stringify(s.zonk(info.typeOf.get(b)!));
      const named = new Map<string, Id[]>();
      // The same name nearer on this way is most likely this value, given on.
      for (const v of new Set(here.flatMap((u) => T.scopeAt(code, caller, u.at)))) if (names[v] && names[v] !== "_" && !out.some((x) => path.includes(x.from) && names[x.variables[0]] === names[v]) && fits(v)) named.set(names[v], [...(named.get(names[v]) ?? []), v]);
      for (const variables of named.values()) {
        const p = { from: caller, variables, path, sure: variables.every(same) };
        out.push({ ...p, holes: path.reduce((n, d) => n + callsOf(code, defs, d)!.filter((u) => !has(code, p, u)).length, 0) });
      }
    }
  }
  return out;
}

// What a call gives: the new input of the definition it is in, or the
// variable itself where it is in scope, the innermost of them.
const has = (code: Code, p: Pick<Passed, "from" | "variables" | "path">, u: { def: Id; at: Id }): Id | undefined =>
  p.path.includes(u.def) ? u.def : u.def === p.from ? T.scopeAt(code, p.from, u.at).filter((b) => p.variables.includes(b)).at(-1) : undefined;

export function passDown(code: Code, names: Names, info: T.Info, defs: Id[], hole: Id, p: Passed, pinned: (d: Id) => boolean): T.TEdit {
  const name = names[p.variables[0]], called = (d: Id) => names[d] ?? "it";
  const stuck = p.path.find(pinned);
  if (stuck) return { ok: false, reason: `${called(stuck)}'s type is pinned, and ${name} would be one more input. Unpin it first` };
  const input = new Map<Id, Id>();
  let c = code, ns = names;
  for (const d of p.path) {
    // A name nothing in the definition has, so its text still reads.
    const taken = new Set(subtree(code, d).flatMap((x) => { const n = code.nodes[x]; return n?.kind === "binder" ? [names[x]] : n?.kind === "ref" ? [names[n.target]] : []; }));
    let label = name;
    for (let k = 2; taken.has(label); k++) label = `${name} ${k}`;
    const r = addParameter(c, ns, d, label);
    if (!r.ok) return r;
    input.set(d, r.select!);
    c = r.code;
    ns = r.names;
  }
  // addParameter gave each call a hole for it, last: here, the value.
  const nodes = c.nodes, put = (at: Id, target: Id) => { nodes[at] = { id: at, kind: "ref", target }; };
  for (const d of p.path) for (const u of (callsOf(code, defs, d) ?? [])) { const v = has(code, p, u); if (v) put((nodes[u.at] as Call).args.at(-1)!, input.get(v) ?? v); }
  put(hole, input.get(p.path[0])!);
  const to = p.path.length, def = p.path[0];
  return T.guardTyped(info, c, ns, T.nextHole(c, def, hole) ?? hole, `Passed ${name} down from ${called(p.from)} through ${to === 1 ? called(def) : `${to} definitions`}.${p.holes ? ` ${p.holes} other ${p.holes === 1 ? "call has a hole" : "calls have a hole"} for it.` : ""}`);
}
