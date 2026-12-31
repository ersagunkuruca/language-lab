// Lists and Maps grouped by which can meet (I1609, step 1): a report, no
// rewrite. The chooser (library-reps.ts) picks one way of storing List for a
// whole program, and one of Map for each key type (map-groups.ts). Two
// values of one type that never meet could each be stored their own way,
// with nothing converted anywhere.
//
// Each List, Map and Set in a type gets a hidden label, and wherever the
// checker made two types equal their labels are made equal too. A
// definition is worked out before its callers and each use of it gets labels
// of its own, as its type variables do, so two calls of `keep` don't join
// what they are given. What is left apart at the end can never meet. This is
// region inference's way of finding which values share a region (Tofte and
// Talpin, POPL 1994), with a way of storing in a region's place.
//
// A field of a data type has one label for the whole program, and so does
// what an effect carries. A builtin's Lists of one type are one, and so are
// those of anything not read here (a call run backwards, an operation of an
// interface not yet resolved): joining too much is never wrong, only coarse.
//
// rep-split.ts moves whole definitions to another way and converts where a
// list crosses; rep-groups.ts says where. Here nothing is converted, and a
// definition may handle lists of several groups.

import { subtree, isCall, type Code, type Id, type NodeOf } from "../model.ts";
import type { Info } from "./infer.ts";
import { jobsAt, type Representation } from "./represent.ts";
import type { Row, Type } from "./types.ts";
import { S } from "./std.ts";

type LType =
  | { t: "var"; v: number | Id }
  | { t: "con"; id: Id; args: LType[]; l: number }
  | { t: "fn"; params: LType[]; ret: LType; eff: Record<Id, LType[]> };

// `jobs`: each job done on the group's values, and whether in a loop.
// `defs`: the definitions doing them. `mixed`: joined through something not
// read here. `at`: the types it is used at, as shown by `show`.
export interface FlowGroup { of: Id; jobs: Map<string, boolean>; defs: Set<Id>; types: Set<string>; mixed: boolean }
export interface FlowGroups { groups: FlowGroup[]; odd: Map<string, number> }

export function flowGroups(code: Code, info: Info, roots: Id[], reps: Map<Id, Representation[]>, opaque: Iterable<Id> = []): FlowGroups {
  const zonk = (t: Type) => info.subst.zonk(t);
  const parent: number[] = [0], global: boolean[] = [true], mixedAt = new Set<number>(), ofLabel: Id[] = [""];
  const find = (l: number): number => { while (parent[l] !== l) l = parent[l] = parent[parent[l]]; return l; };
  const label = (of: Id, isGlobal = false): number => { parent.push(parent.length); global.push(isGlobal); ofLabel.push(of); return parent.length - 1; };
  interface Done { job: string; loop: boolean; def: Id }
  const jobs = new Map<number, Map<string, Done>>();
  const typesAt = new Map<number, Set<string>>();
  const put = (l: number, d: Done) => {
    l = find(l);
    let m = jobs.get(l);
    if (!m) jobs.set(l, (m = new Map()));
    const k = `${d.job} ${d.def}`, was = m.get(k);
    if (!was) m.set(k, d); else if (d.loop && !was.loop) m.set(k, d);
  };
  const join = (a: number, b: number) => {
    a = find(a); b = find(b);
    if (a === b || !a || !b) return;
    parent[b] = a;
    if (global[b]) global[a] = true;
    if (mixedAt.has(b)) mixedAt.add(a);
    const m = jobs.get(b);
    if (m) { jobs.delete(b); for (const d of m.values()) put(a, d); }
    const ts = typesAt.get(b);
    if (ts) { typesAt.delete(b); let to = typesAt.get(a); if (!to) typesAt.set(a, (to = new Set())); for (const t of ts) to.add(t); }
  };
  const odd = new Map<string, number>();
  const oddly = (what: string) => odd.set(what, (odd.get(what) ?? 0) + 1);

  const shown = (t: LType): string => (t.t === "var" ? "a" : t.t === "con" ? `${t.id}${t.args.length ? `(${t.args.map(shown).join()})` : ""}` : `(${t.params.map(shown).join()})->${shown(t.ret)}`);
  // What an effect carries: one label for each effect and type.
  const carried = new Map<string, LType>();
  const row = (r: Row): Record<Id, LType[]> => {
    const out: Record<Id, LType[]> = {};
    const full = info.subst.resolveRow(r);
    for (const [e, ts] of Object.entries(full.args ?? {})) out[e] = ts.map((t, i) => {
      const bare = decorate(t, true), k = `${e} ${i} ${shown(bare)}`;
      if (!carried.has(k)) carried.set(k, bare);
      return carried.get(k)!;
    });
    return out;
  };
  const decorate = (t: Type, isGlobal = false): LType => {
    t = zonk(t);
    if (t.t === "var") return t;
    if (t.t === "con") return { t: "con", id: t.id, args: t.args.map((a) => decorate(a, isGlobal)), l: reps.has(t.id) ? label(t.id, isGlobal) : 0 };
    return { t: "fn", params: t.params.map((p) => decorate(p, isGlobal)), ret: decorate(t.ret, isGlobal), eff: row(t.eff) };
  };
  const labels = (t: LType, out: [number, LType][] = []): [number, LType][] => {
    if (t.t === "con") { if (t.l) out.push([t.l, t]); t.args.forEach((a) => labels(a, out)); }
    else if (t.t === "fn") { [...t.params, t.ret].forEach((a) => labels(a, out)); for (const e in t.eff) t.eff[e].forEach((a) => labels(a, out)); }
    return out;
  };
  const unify = (a: LType, b: LType, why = "types"): void => {
    if (a === b) return;
    if (a.t === "con" && b.t === "con" && a.id === b.id) {
      join(a.l, b.l);
      for (let i = 0; i < Math.min(a.args.length, b.args.length); i++) unify(a.args[i], b.args[i], why);
    } else if (a.t === "fn" && b.t === "fn") {
      if (a.params.length !== b.params.length) return coarse([a, b], `${why}: inputs`);
      a.params.forEach((p, i) => unify(p, b.params[i], why));
      unify(a.ret, b.ret, why);
      for (const e in a.eff) if (b.eff[e]) a.eff[e].forEach((x, i) => unify(x, b.eff[e][i], why));
    } else if (labels(a).length + labels(b).length) coarse([a, b], why);
  };
  // Not read: every label of one type (as written) is one.
  const coarse = (ts: LType[], why?: string) => {
    const by = new Map<string, number>();
    for (const t of ts) for (const [l, at] of labels(t)) {
      const k = shown(at), was = by.get(k);
      if (was) join(was, l); else by.set(k, l);
      if (why) mixedAt.add(find(l));
    }
    if (why && by.size) oddly(why);
  };

  // A data type's field, with its type's inputs as variables by their ids.
  const owner = new Map<Id, Id>();
  for (const d of code.defs) { const b = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""]; if (b?.kind === "typedef") for (const v of b.variants) { owner.set(v, d); for (const f of (code.nodes[v] as NodeOf<"variant">).fields) owner.set(f, d); } }
  const typedef = (d: Id) => code.nodes[(code.nodes[d] as NodeOf<"def">).body!] as NodeOf<"typedef">;
  const fieldKept = new Map<Id, LType>();
  const written = (id: Id, params: Set<Id>, within: Id): LType => {
    const n = code.nodes[id];
    if (n?.kind === "tref") {
      if (params.has(n.target)) return { t: "var", v: n.target };
      return { t: "con", id: n.target, args: n.args.map((a) => written(a, params, within)), l: reps.has(n.target) ? label(n.target, true) : 0 };
    }
    if (n?.kind === "tfun") return { t: "fn", params: n.params.map((p) => written(p, params, within)), ret: written(n.result, params, within), eff: {} };
    return { t: "var", v: id };
  };
  const fieldAt = (field: Id, at: LType): LType => {
    const d = owner.get(field)!, td = typedef(d);
    let t = fieldKept.get(field);
    if (!t) fieldKept.set(field, (t = written((code.nodes[field] as NodeOf<"field">).type, new Set(td.params), d)));
    const args = at.t === "con" ? at.args : [];
    const given = (x: LType): LType => {
      if (x.t === "var") { const i = td.params.indexOf(x.v as Id); return i >= 0 && args[i] ? args[i] : x; }
      // The type itself, at the same inputs: the rest of the same list.
      if (x.t === "con" && x.id === d && at.t === "con" && x.args.every((a, i) => a.t === "var" && a.v === td.params[i])) return at;
      if (x.t === "con") return x.args.length ? { ...x, args: x.args.map(given) } : x;
      return { ...x, params: x.params.map(given), ret: given(x.ret) };
    };
    return given(t);
  };

  const costed = new Set<Id>(), implemented = new Set<Id>(opaque), typeOfJob = new Map<Id, Id>();
  for (const [ty, rs] of reps) for (const r of rs) { for (const j in r.cost) { costed.add(j); if (!typeOfJob.has(j)) typeOfJob.set(j, ty); } for (const j in r.impl) { implemented.add(j); if (code.nodes[j]) typeOfJob.set(j, ty); } }
  const asJobs = [...reps].map(([ty, rs]) => [ty, jobsAt(code, rs)] as const);

  // A definition's type with its labels, and what it does to those a caller
  // sees, copied at each use.
  const schemes = new Map<Id, LType>();
  const lts = new Map<Id, LType>();
  const typed = (x: Id): LType => { const t = info.typeOf.get(x); return t ? decorate(t) : { t: "var", v: x }; };
  let current: Id = "", loop = false;
  const instance = (target: Id, x: Id): LType => {
    const sc = schemes.get(target)!, inst = typed(x);
    const fresh = new Map<number, number>();
    const f = (l: number): number => {
      if (!l) return 0;
      l = find(l);
      if (global[l]) return l;
      let n = fresh.get(l);
      if (n === undefined) {
        fresh.set(l, (n = label(ofLabel[l])));
        if (mixedAt.has(l)) mixedAt.add(n);
        for (const d of jobs.get(l)?.values() ?? []) put(n, { ...d, loop: d.loop || loop });
      }
      return n;
    };
    const vars = new Map<number | Id, LType>();
    const go = (s: LType, i: LType): void => {
      if (s.t === "var") { const was = vars.get(s.v); if (was) unify(was, i, "a variable"); else vars.set(s.v, i); return; }
      if (s.t === "con" && i.t === "con" && s.id === i.id) { if (s.l) join(f(s.l), i.l); s.args.forEach((a, k) => i.args[k] && go(a, i.args[k])); return; }
      if (s.t === "fn" && i.t === "fn" && s.params.length === i.params.length) {
        s.params.forEach((p, k) => go(p, i.params[k])); go(s.ret, i.ret);
        for (const e in s.eff) if (i.eff[e]) s.eff[e].forEach((a, k) => go(a, i.eff[e][k]));
        return;
      }
      if (labels(s).length + labels(i).length) coarse([i], "a definition used at another type");
    };
    go(sc, inst);
    return inst;
  };

  // Calls going down a definition, in a loop or not, as represent.ts looped.
  const walkDef = (d: Id) => {
    current = d;
    const def = code.nodes[d] as NodeOf<"def">;
    const go = (x: Id): LType => {
      const was = lts.get(x);
      if (was) return was;
      const t = read(x);
      lts.set(x, t);
      return t;
    };
    const inLoop = <T>(f: () => T, on = true): T => { const was = loop; loop ||= on; try { return f(); } finally { loop = was; } };
    const bind = (b: Id, t: LType) => { const was = lts.get(b); if (was) unify(was, t, "a name"); else lts.set(b, t); };
    const jobHere = (x: Id, t: LType) => {
      for (const [ty, jobAt] of asJobs) {
        const js = jobAt(x, d);
        if (!js.length) continue;
        const ls = labels(t).filter(([, a]) => a.t === "con" && a.id === ty);
        for (const j of js) for (const [l] of ls) put(l, { job: j, loop, def: d });
      }
    };
    const read = (x: Id): LType => {
      const n = code.nodes[x];
      switch (n?.kind) {
        case "lit": return typed(x);
        case "ref": {
          const to = code.nodes[n.target];
          if (to?.kind === "binder") {
            const b = lts.get(n.target);
            // A let's generic value: each use an instance, joined here.
            if (info.letSchemes?.has(n.target) && b) { const i = typed(x); coarse([b, i], "a generic let"); return i; }
            return b ?? (lts.set(n.target, typed(n.target)), lts.get(n.target)!);
          }
          if (to?.kind === "variant" || to?.kind === "field") {
            const t = typed(x), owned = owner.get(n.target);
            if (!owned) return t;
            const td = typedef(owned);
            if (td.effect) {
              // An operation: what it takes and gives is what the effect carries.
              if (t.t === "fn" && to.kind === "variant") {
                const args = t.eff[owned];
                const self: LType = { t: "con", id: owned, args: args ?? [], l: 0 };
                to.fields.forEach((f, i) => t.params[i] && unify(t.params[i], fieldAt(f, self), "an operation"));
                if (to.returns) { const k = `returns ${n.target}`; let r = carried.get(k); if (!r) carried.set(k, (r = written(to.returns, new Set(td.params), owned))); unify(given(r, td.params, args ?? []), t.ret, "an operation"); }
              }
              return t;
            }
            if (td.interface) { coarse([t], "an interface's operation"); return t; }
            if (to.kind === "field") { if (t.t === "fn") unify(t.ret, fieldAt(n.target, t.params[0]), "a field"); return t; }
            if (t.t === "fn") to.fields.forEach((f, i) => t.params[i] && unify(t.params[i], fieldAt(f, t.ret), "a case"));
            jobHere(x, t.t === "fn" ? { ...(t.ret as LType & { t: "con" }), args: [] } : t);
            return t;
          }
          if (to?.kind === "def") {
            if (n.target === S.listOf || (!schemes.has(n.target) && !group.has(n.target))) { const t = typed(x); if (n.target !== S.listOf) coarse([t], "a definition not reached"); return t; }
            const t = group.has(n.target) ? own(n.target) : instance(n.target, x);
            jobHere(x, t);
            return t;
          }
          const t = typed(x);
          coarse([t]);
          return t;
        }
        case "call": {
          if (!isCall(n)) {
            const parts = [n.fn, ...Object.values((n as { given: Record<string, Id> }).given ?? {}), ...((n as { body?: Id }).body ? [(n as { body: Id }).body] : [])].filter((p) => code.nodes[p]);
            const t = typed(x);
            coarse([t, ...parts.map(go)], "a call by name");
            return t;
          }
          const fk = code.nodes[n.fn];
          // A let: its value first, so that what is bound is read.
          if (fk?.kind === "lambda" && fk.params.length === n.args.length) n.args.forEach((a, i) => { const l = code.nodes[a]; bind(fk.params[i], inLoop(() => go(a), l?.kind === "lambda" && l.params.length > 0)); });
          const f = go(n.fn);
          const as = n.args.map((a) => { const l = code.nodes[a]; return inLoop(() => go(a), l?.kind === "lambda" && l.params.length > 0); });
          if (fk?.kind === "ref" && fk.target === S.listOf) {
            const t = typed(x);
            if (t.t === "con") as.forEach((a) => unify(a, t.args[0], "a written list"));
            return t;
          }
          if (f.t !== "fn" || f.params.length !== as.length) { const t = typed(x); coarse([f, t, ...as], "a call with other inputs"); return t; }
          as.forEach((a, i) => unify(f.params[i], a, "an input"));
          return f.ret;
        }
        case "lambda": {
          const t = typed(x);
          if (t.t !== "fn") return t;
          n.params.forEach((p, i) => bind(p, t.params[i]));
          const r = go(n.body);
          unify(t.ret, r, "an answer");
          if (n.results?.length) coarse([t, ...n.results.map(typed)], "results");
          return t;
        }
        case "match": case "fold": {
          const s = go(n.scrutinee), t = typed(x);
          jobHere(x, s.t === "con" ? { ...s, args: [] } : s);
          for (const a of n.arms) {
            const arm = code.nodes[a] as NodeOf<"arm">, v = code.nodes[arm.variant];
            const eff = owner.get(arm.variant) && typedef(owner.get(arm.variant)!).effect;
            if (v?.kind === "variant" && !eff) arm.binds.forEach((b, i) => v.fields[i] && bind(b, fieldAt(v.fields[i], s)));
            else if (eff) coarse([t, ...arm.binds.map((b) => { const bt = typed(b); bind(b, bt); return bt; }), ...Object.values(carried)], "a handler");
            arm.results?.forEach((r, i) => {
              if (!r) return;
              const rt = typed(r), whole = v?.kind === "variant" ? fieldAt(v.fields[i], s) : undefined;
              if (whole === s || rt.t === t.t && shown(rt) === shown(t)) unify(rt, t, "a fold's answer"); else coarse([rt, t], "a fold inside another type");
              bind(r, rt);
            });
            if (arm.value) go(arm.value);
            unify(t, inLoop(() => go(arm.body), n.kind === "fold"), "an arm");
          }
          if (n.kind === "match" && n.otherwise) unify(t, go(n.otherwise), "an arm");
          return t;
        }
        case "def": case "hole": case "builtin": default: return typed(x);
      }
    };
    if (def.body) unify(own(d), go(def.body), "a definition");
  };
  const given = (x: LType, params: Id[], args: LType[]): LType => (x.t === "var" ? args[params.indexOf(x.v as Id)] ?? x : x.t === "con" ? { ...x, args: x.args.map((a) => given(a, params, args)) } : { ...x, params: x.params.map((a) => given(a, params, args)), ret: given(x.ret, params, args) });

  // The definitions reached, those calling each other together, each group
  // before what calls it (Tarjan).
  let group = new Set<Id>();
  const own = (d: Id): LType => { let t = schemes.get(d); if (!t) { const sc = info.schemes.get(d)?.type ?? info.typeOf.get(d); schemes.set(d, (t = sc ? decorate(sc) : { t: "var", v: d })); } return t; };
  const isValue = (d: Id) => { const n = code.nodes[d]; return n?.kind === "def" && !!n.body && code.nodes[n.body]?.kind !== "typedef"; };
  const refs = (d: Id) => (implemented.has(d) ? [] : [...new Set(subtree(code, d).flatMap((x) => { const n = code.nodes[x]; return n.kind === "ref" && isValue(n.target) ? [n.target] : []; }))]);
  const index = new Map<Id, number>(), low = new Map<Id, number>(), stack: Id[] = [], on = new Set<Id>(), sccs: Id[][] = [];
  const reachFrom = (r: Id) => {
    const open: { d: Id; next: Id[]; i: number }[] = [];
    const enter = (d: Id) => { index.set(d, index.size); low.set(d, index.get(d)!); stack.push(d); on.add(d); open.push({ d, next: refs(d), i: 0 }); };
    enter(r);
    while (open.length) {
      const top = open.at(-1)!;
      if (top.i < top.next.length) { const y = top.next[top.i++]; if (!index.has(y)) enter(y); else if (on.has(y)) low.set(top.d, Math.min(low.get(top.d)!, index.get(y)!)); continue; }
      open.pop();
      if (open.length) low.set(open.at(-1)!.d, Math.min(low.get(open.at(-1)!.d)!, low.get(top.d)!));
      if (low.get(top.d) === index.get(top.d)) { const c: Id[] = []; for (let y; (y = stack.pop()!); ) { on.delete(y); c.push(y); if (y === top.d) break; } sccs.push(c); }
    }
  };
  for (const r of roots) if (isValue(r) && !index.has(r)) reachFrom(r);
  // Called in a loop from anywhere, for the labels no caller sees.
  for (const c of sccs) {
    group = new Set(c);
    for (const d of c) own(d);
    const itself = c.length > 1 || refs(c[0]).includes(c[0]);
    for (const d of c) {
      if (implemented.has(d) || code.nodes[(code.nodes[d] as NodeOf<"def">).body!]?.kind === "builtin") {
        coarse([own(d)]);
        continue;
      }
      loop = itself;
      walkDef(d);
    }
  }
  // Each label left, once: those a caller sees were copied to where the
  // definition is used, so what is on the definition's own is dropped but
  // for the roots'.
  const copied = new Set<number>();
  for (const [d, t] of schemes) if (!roots.includes(d)) for (const [l] of labels(t)) if (!global[find(l)]) copied.add(find(l));
  // The types each is used at.
  for (const t of lts.values()) for (const [l, at] of labels(t)) { const r = find(l); let s = typesAt.get(r); if (!s) typesAt.set(r, (s = new Set())); if (s.size < 4) s.add(shown(at)); }
  const groups: FlowGroup[] = [];
  for (const [l, m] of jobs) {
    if (find(l) !== l || copied.has(l)) continue;
    const js = new Map<string, boolean>(), defs = new Set<Id>();
    for (const d of m.values()) { js.set(d.job, (js.get(d.job) ?? false) || d.loop); defs.add(d.def); }
    groups.push({ of: ofLabel[l], jobs: js, defs, types: typesAt.get(l) ?? new Set(), mixed: mixedAt.has(l) });
  }
  return { groups, odd };
}
