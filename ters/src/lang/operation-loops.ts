// Recursion through an interface's operation (I2052). `size` called on a
// Crate inside Crate's own size is a call of itself, but the name it calls
// is the interface's, so the calls between definitions don't show it: it
// was typed as ending, and never ended. Once every use's type is known,
// each use of an operation is a call of the implementation at that type
// (what GHC's specialiser and our arith.ts make it), and the loops those
// calls close are checked to end as any recursion is (infer.ts terminates).
//
// A generic definition calls the operations at its caller's types, so what
// is followed is a definition at the types it is used at, not the
// definition alone: `+` at Dual Float64 calls Float64's, never itself.

import { derivedFrom, isCall, subtree, withNodes, type Code, type Id, type Node, type NodeOf } from "../model.ts";
import { implementationOf, type Info } from "./infer.ts";
import { packs } from "./packing.ts";
import type { Scheme, Type } from "./types.ts";

type Env = ReadonlyMap<number, Type>;
interface At { member: Id; env: Env; out: { to: string; ref: Id; op: boolean }[] }

// What a type's variables stand for where it is used as `at`.
function matched(t: Type, at: Type, env: Map<number, Type>): void {
  if (t.t === "var") { if (!env.has(t.v)) env.set(t.v, at); return; }
  if (t.t === "con" && at.t === "con" && t.id === at.id) t.args.forEach((a, i) => at.args[i] && matched(a, at.args[i], env));
  if (t.t === "fn" && at.t === "fn") { t.params.forEach((p, i) => at.params[i] && matched(p, at.params[i], env)); matched(t.ret, at.ret, env); }
}
function put(t: Type, env: Env): Type {
  if (t.t === "var") return env.get(t.v) ?? t;
  if (t.t === "con") return t.args.length ? { ...t, args: t.args.map((a) => put(a, env)) } : t;
  return { ...t, params: t.params.map((p) => put(p, env)), ret: put(t.ret, env) };
}
const cons = (t: Type): Id[] => (t.t === "con" ? [t.id, ...t.args.flatMap(cons)] : t.t === "fn" ? [...t.params, t.ret].flatMap(cons) : []);
const shape = (t: Type): string => (t.t === "con" ? `${t.id}(${t.args.map(shape).join()})` : t.t === "var" ? `?${t.v}` : `[${t.params.map(shape).join()}>${shape(t.ret)}]`);

// More types than this for the uses reached: they grow at each turn
// (size of a Box a asking size of a Box (Box a)), so the loop is read by
// definition alone.
const MANY = 2000;

// The implementations' functions (a definition, or a lambda in the record;
// the record itself for one that is the library's) that may call themselves
// without end through an operation, each with the operations it is run as.
// `own`: the program's definitions, not the library's.
export function loopsThroughOperations(code: Code, info: Info, own: (d: Id) => boolean, interfaceOf: (field: Id) => Id | undefined, ends: (code: Code, group: Id[], lambdaOf: (m: Id) => Node | null) => boolean): Map<Id, Set<Id>> {
  const nodes = code.nodes, found = new Map<Id, Set<Id>>();
  const impls = [...new Set(info.implementations?.values() ?? [])].filter(own);
  if (!impls.length) return found;
  const zonk = (t: Type | undefined) => t && info.subst.zonk(t);
  const lambdaOf = (m: Id): Node | null => { const n = nodes[m]; return n?.kind === "lambda" ? n : n?.kind === "def" && n.body ? nodes[n.body] ?? null : null; };
  // The function an implementation gives its interface's i-th operation.
  const given = (impl: Id, iface: Id, field: Id): Id | undefined => {
    const td = nodes[(nodes[iface] as NodeOf<"def">).body!] as NodeOf<"typedef">, i = (nodes[td.variants[0]] as NodeOf<"variant">).fields.indexOf(field);
    const body = nodes[(nodes[impl] as NodeOf<"def">).body ?? ""], a = isCall(body) ? nodes[body.args[i]] : undefined;
    return a?.kind === "lambda" ? a.id : a?.kind === "ref" && nodes[a.target]?.kind === "def" ? a.target : undefined;
  };
  // Types the program's own implementations are at: a library definition
  // used at none of them can't come back to one.
  const mine = new Set<Id>();
  for (const d of impls) { const t = zonk(info.schemes.get(d)?.type); if (t?.t === "con") for (const a of t.args) if (a.t === "con") mine.add(a.id); }
  const asks = (sc: Scheme) => !!(sc.needs?.length || sc.arith?.length || sc.less?.length || sc.ordered?.length);

  const givenBy = new Map<Id, Id>();
  const at = new Map<string, At>(), todo: string[] = [];
  const reach = (member: Id, env: Env): string => {
    const key = `${member}|${[...env].map(([v, t]) => `${v}=${shape(t)}`).join(";")}`;
    if (!at.has(key)) { at.set(key, { member, env, out: [] }); todo.push(key); }
    return key;
  };
  // An implementation's operation at a type, its variables those of the type.
  const implementation = (impl: Id, iface: Id, field: Id, t: Type | null): string | undefined => {
    const m = given(impl, iface, field);
    if (m === undefined) return undefined;
    if (own(impl)) givenBy.set(m, impl);
    const env = new Map<number, Type>(), sc = info.schemes.get(impl), of = zonk(sc?.type);
    if (t && of?.t === "con") matched(of.args[0], t, env);
    // One that is a definition of its own has that definition's variables.
    if (nodes[m]?.kind === "def") {
      const body = nodes[(nodes[impl] as NodeOf<"def">).body!], i = isCall(body) ? body.args.find((a) => { const r = nodes[a]; return r?.kind === "ref" && r.target === m; }) : undefined;
      const theirs = zonk(info.schemes.get(m)?.type), used = i !== undefined ? zonk(info.typeOf.get(i)) : undefined, mapped = new Map<number, Type>();
      if (theirs && used) matched(theirs, put(used, env), mapped);
      return reach(m, mapped);
    }
    return reach(m, env);
  };
  const interfaces = new Map<Id, Id[]>();
  for (const d of impls) {
    const t = zonk(info.schemes.get(d)?.type);
    if (t?.t !== "con" || nodes[t.id]?.kind !== "def") continue;
    const td = nodes[(nodes[t.id] as NodeOf<"def">).body ?? ""];
    if (td?.kind !== "typedef" || !td.interface) continue;
    interfaces.set(t.id, [...(interfaces.get(t.id) ?? []), d]);
    for (const f of (nodes[td.variants[0]] as NodeOf<"variant">).fields) implementation(d, t.id, f, null);
  }
  let grew = false;
  while (todo.length) {
    if (at.size > MANY) { grew = true; break; }
    const here = at.get(todo.pop()!)!, lam = lambdaOf(here.member);
    if (!lam) continue;
    for (const id of subtree(code, lam.id)) {
      const n = nodes[id];
      if (n?.kind !== "ref") continue;
      const iface = interfaceOf(n.target);
      if (iface !== undefined) {
        const t = zonk(info.opAt?.get(id));
        if (!t) continue;
        const now = put(t, here.env);
        // A packed value's is that of whatever it packs (L256).
        const to = now.t !== "con" ? [] : packs(code, now.id, iface) ? (interfaces.get(iface) ?? []).map((d) => implementation(d, iface, n.target, null))
          : [implementationOf(info, iface, now)].map((d) => d && (own(d) || cons(now).some((c) => mine.has(c))) ? implementation(d, iface, n.target, now) : undefined);
        for (const x of to) if (x) here.out.push({ to: x, ref: id, op: true });
      } else if (nodes[n.target]?.kind === "def") {
        const sc = info.schemes.get(n.target), used = zonk(info.typeOf.get(id));
        if (!sc || !used || !lambdaOf(n.target)) continue;
        const env = new Map<number, Type>();
        if (sc.vars.length) matched(zonk(sc.type)!, put(used, here.env), env);
        if (!own(n.target) && !(asks(sc) && [...env.values()].some((t) => cons(t).some((c) => mine.has(c))))) continue;
        here.out.push({ to: reach(n.target, env), ref: id, op: false });
      }
    }
  }
  // By definition alone, where the types grow.
  const by = new Map<string, { member: Id; out: { to: string; ref: Id; op: boolean }[] }>();
  if (!grew) for (const [k, x] of at) by.set(k, x);
  else for (const x of at.values()) {
    const m = by.get(x.member) ?? { member: x.member, out: [] };
    m.out.push(...x.out.map((o) => ({ ...o, to: at.get(o.to)!.member })));
    by.set(x.member, m);
  }
  for (const loop of loopsIn(by)) {
    const within = new Set(loop), members = [...new Set(loop.map((k) => by.get(k)!.member))];
    const turns = loop.flatMap((k) => by.get(k)!.out.filter((o) => within.has(o.to)));
    if (!turns.some((o) => o.op)) continue;
    // Each use of an operation in the loop read as a call of what it runs.
    const runs = new Map<Id, Id>();
    let one = !grew;
    for (const o of turns) if (o.op) { const m = by.get(o.to)!.member; if (runs.has(o.ref) && runs.get(o.ref) !== m) one = false; runs.set(o.ref, m); }
    const read: Code = { ...code, nodes: withNodes(nodes, Object.fromEntries([...runs].map(([r, m]) => [r, { ...nodes[r], target: m } as Node]))) };
    derivedFrom(read, code, new Set(runs.keys()), true);
    if (one && ends(read, members, (m) => lambdaOf(m))) continue;
    // A library definition given as an operation: said of the record.
    for (const o of turns) if (o.op) {
      const m = by.get(o.to)!.member, at = nodes[m]?.kind === "lambda" || own(m) ? m : givenBy.get(m) ?? m;
      found.set(at, (found.get(at) ?? new Set()).add((nodes[o.ref] as NodeOf<"ref">).target));
    }
  }
  return found;
}

// The groups of nodes that come back to themselves (Tarjan, 1972).
function loopsIn(g: Map<string, { out: { to: string }[] }>): string[][] {
  const index = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), stack: string[] = [], out: string[][] = [];
  for (const root of g.keys()) {
    if (index.has(root)) continue;
    const path: [string, number][] = [[root, 0]];
    while (path.length) {
      const top = path[path.length - 1], [v, i] = top;
      if (i === 0) { index.set(v, index.size); low.set(v, index.get(v)!); stack.push(v); on.add(v); }
      const next = g.get(v)!.out[i];
      if (next) {
        top[1]++;
        if (!index.has(next.to)) path.push([next.to, 0]);
        else if (on.has(next.to)) low.set(v, Math.min(low.get(v)!, index.get(next.to)!));
        continue;
      }
      path.pop();
      const from = path[path.length - 1]?.[0];
      if (from !== undefined) low.set(from, Math.min(low.get(from)!, low.get(v)!));
      if (low.get(v) !== index.get(v)) continue;
      const group: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); group.push(w); } while (w !== v);
      if (group.length > 1 || g.get(v)!.out.some((o) => o.to === v)) out.push(group);
    }
  }
  return out;
}
