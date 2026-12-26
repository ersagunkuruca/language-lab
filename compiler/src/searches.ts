// Searches passed as values (effects step 2b, EFFECTS-ONE-FORM-2026-12-11.md):
// Choice becomes plain code, as handlers that answer in place did in step 1
// (evidence.ts). A function on a search's path takes three more inputs:
// where its answers go (`k`, given an answer and what the search has so
// far, gives what it has then), whether the search is done (`stop`), and
// what it has so far (`s`); it gives what the search has after its
// answers. `one of(xs)` gives each item in turn to the rest of the path,
// until stop; `fail()` gives what the search had; a builtin that may have
// no answer (divide, item at) is asked through `optional` and goes on only
// with its answer. `all`, `count`, `first` and `optional` start the path
// with a list, a count or none, and a `k` that adds to it.
//
// The rest of the path after a choice is made into a function where the
// choice is, so code after a choice runs once for each answer, in order:
// depth first, the items of `one of` as written, as the evaluator runs it.
//
// Only paths whose other effects answer in place are taken (after step 1,
// those are plain calls); a path that waits, a function performing Choice
// passed as a value, a fold or a relation used on the path leave the
// program as it was, lowered by each target's own search (scalar.ts's
// several functions). On by default since 12-12 (step 2c: the whole suite
// passed with it on, and compiler/gaps/bench-searches.ts is unchanged);
// TERS_NO_SEARCHES turns it off.

import { freshId, isCall, copyNodes, dependenciesOfAll, subtree, type Code, type Id, type Node, type NodeOf } from "../../ters/src/model.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { laterOps } from "../../ters/src/lang/later-ops.ts";
import { S, SIGS } from "../../ters/src/lang/std.ts";
import { Subst } from "../../ters/src/lang/types.ts";
import { ABORT, CONS, FALSE, NIL, NONE, PAIR_V, SOME, STATE, STATE_OPS, TRUE, UNIT_V } from "../../ters/src/lang/std-ids.ts";
import { INT_OPS } from "../../ters/src/lang/std.ts";
import { CHOICE, DIVERGE, type Type } from "../../ters/src/lang/types.ts";
import { envSet } from "./zero-parts.ts";
import { PRELUDE_DEFS, writtenAs } from "../../ters/src/lang/prelude-ids.ts";

type Names = Record<Id, string>;
class Left extends Error {}
const debug = () => envSet("TERS_SEARCHES_DEBUG");

export function withSearches(code: Code, info: Info, names: Names, roots: Id[]): { code: Code; info: Info; names: Names } {
  if (envSet("TERS_NO_SEARCHES")) return { code, info, names };
  let next: { code: Code; names: Names } | null;
  try { next = searched(code, info, names, roots); } catch (x) {
    if (!(x instanceof Left)) throw x;
    if (debug()) console.error(`searches: left: ${x.message}`);
    return { code, info, names };
  }
  if (!next) return { code, info, names };
  const checked = infer(next.code, next.names, undefined, info.options);
  if (checked.errors.length) {
    if (debug()) console.error("searches: doesn't check:", checked.errors.slice(0, 3).map((p) => JSON.stringify(p).slice(0, 300)));
    return { code, info, names };
  }
  if (debug()) console.error(`searches: passed, defs ${code.defs.length} -> ${next.code.defs.length}`);
  return { code: next.code, info: checked, names: next.names };
}

const SEARCHES: Id[] = [S.all, S.count, S.first, S.optional];

function searched(code: Code, info: Info, names: Names, roots: Id[]): { code: Code; names: Names } | null {
  const nodes: Record<Id, Node> = copyNodes(code.nodes);
  const defs = [...code.defs];
  const newNames: Names = { ...names };
  const s = info.subst;
  const reached = [...roots, ...dependenciesOfAll(code, roots)].filter((d) => code.nodes[d]?.kind === "def" && (code.nodes[d] as NodeOf<"def">).body);
  const typeOf = (id: Id): Type | undefined => { for (let i: Info | undefined = info; i; i = i.layer) { const t = i.typeOf.get(id); if (t) return t; } return undefined; };
  const rowHasState = (t: Type | undefined) => { if (!t) return false; const z = s.resolve(t); return z.t === "fn" && s.resolveRow(z.eff).effs.includes(STATE); };
  const rowHasChoice = (t: Type | undefined) => { if (!t) return false; const z = s.resolve(t); return z.t === "fn" && s.resolveRow(z.eff).effs.includes(CHOICE); };

  const binder = (name: string): Id => { const id = freshId(); nodes[id] = { id, kind: "binder" }; newNames[id] = name; return id; };
  const ref = (target: Id): Id => { const id = freshId(); nodes[id] = { id, kind: "ref", target }; return id; };
  const call = (fn: Id, args: Id[]): Id => { const id = freshId(); nodes[id] = { id, kind: "call", fn, args }; return id; };
  const lambda = (params: Id[], body: Id): Id => { const id = freshId(); nodes[id] = { id, kind: "lambda", params, body }; return id; };
  const arm = (variant: Id, binds: Id[], body: Id): Id => { const id = freshId(); nodes[id] = { id, kind: "arm", variant, binds, results: binds.map(() => null), body }; return id; };
  const match = (scrutinee: Id, arms: Id[]): Id => { const id = freshId(); nodes[id] = { id, kind: "match", scrutinee, arms, otherwise: null }; return id; };
  const let_ = (name: string, value: Id, body: (b: Id) => Id): Id => { const b = binder(name); return call(lambda([b], body(b)), [value]); };
  const def = (name: string, body: Id): Id => { const d = freshId(); nodes[d] = { id: d, kind: "def", body } as Node; defs.push(d); newNames[d] = name; return d; };

  // each choice(xs, k, stop, s): each item given to k in turn, until stop.
  let eachDef: Id | null = null;
  const each = (): Id => {
    if (eachDef) return eachDef;
    const d = freshId();
    eachDef = d;
    const xs = binder("items"), k = binder("k"), stop = binder("stop"), sv = binder("so far");
    const x = binder("item"), rest = binder("rest");
    const body = match(ref(xs), [
      arm(NIL, [], ref(sv)),
      arm(CONS, [x, rest], let_("so far", call(ref(k), [ref(x), ref(sv)]), (s2) => match(call(ref(stop), [ref(s2)]), [
        arm(TRUE, [], ref(s2)),
        arm(FALSE, [], call(ref(d), [ref(rest), ref(k), ref(stop), ref(s2)])),
      ]))),
    ]);
    nodes[d] = { id: d, kind: "def", body: lambda([xs, k, stop, sv], body) } as Node;
    defs.push(d);
    newNames[d] = "each choice";
    return d;
  };
  // reversed(xs, acc): all's answers were added at the front.
  let revDef: Id | null = null;
  const reversed = (): Id => {
    if (revDef) return revDef;
    const d = freshId();
    revDef = d;
    const xs = binder("items"), acc = binder("reversed"), x = binder("item"), rest = binder("rest");
    nodes[d] = { id: d, kind: "def", body: lambda([xs, acc], match(ref(xs), [
      arm(NIL, [], ref(acc)),
      arm(CONS, [x, rest], call(ref(d), [ref(rest), call(ref(CONS), [ref(x), ref(acc)])])),
    ])) } as Node;
    defs.push(d);
    newNames[d] = "answers in order";
    return d;
  };

  // Does a call of fn choose by itself? A row variable only the caller's
  // row fills (print's, an operation's, a pure definition's) doesn't.
  function callChooses(fn: Id, orig: Map<Id, Id>): boolean {
    const at = typeOf(orig.get(fn) ?? fn);
    if (!rowHasChoice(at)) return false;
    const f = nodes[fn];
    if (f?.kind !== "ref") return true;
    const t = nodes[f.target];
    if (t?.kind === "variant") return false;
    const declared = t?.kind === "builtin" ? SIGS[f.target]?.(new Subst()) : t?.kind === "def" ? info.schemes.get(f.target)?.type : undefined;
    if (!declared) return true;
    const sub = t?.kind === "builtin" ? new Subst() : s;
    const z = sub.resolve(declared);
    if (z.t !== "fn") return true;
    const r = sub.resolveRow(z.eff);
    if (r.effs.includes(CHOICE)) return true;
    // Its row shared with a function it is given: that one may choose.
    const inParams = (x: Type): boolean => { const y = sub.resolve(x); if (y.t === "con") return y.args.some(inParams); if (y.t !== "fn") return false; const ry = sub.resolveRow(y.eff); return (r.tail !== null && ry.tail === r.tail) || y.params.some(inParams) || inParams(y.ret); };
    return z.params.some(inParams);
  }
  // Does evaluating id choose? Lambdas are not entered unless applied
  // where they are written (a let); one performing Choice elsewhere is a
  // function passed as a value, not taken.
  const chooses = (id: Id, orig: Map<Id, Id>): boolean => {
    const n = nodes[id];
    if (!n) return false;
    // Inside a with state on the path its operations go in order too.
    if (state !== null && statefulCall(n)) return true;
    if (state !== null && isCall(n) && nodes[n.fn]?.kind === "ref" && nodes[(nodes[n.fn] as NodeOf<"ref">).target]?.kind === "def" && rowHasState(info.schemes.get((nodes[n.fn] as NodeOf<"ref">).target)?.type)) return true;
    if (n.kind === "lambda") return false;
    if (n.kind === "call" && !isCall(n)) return rowHasChoice(typeOf(orig.get(n.fn) ?? n.fn));
    if (isCall(n)) {
      const f = nodes[n.fn];
      if (f?.kind === "ref" && SEARCHES.includes(f.target)) return n.args.slice(1).some((a) => chooses(a, orig));
      if (f?.kind === "lambda") return f.body !== undefined && (chooses(f.body, orig) || n.args.some((a) => chooses(a, orig)));
      return callChooses(n.fn, orig) || chooses(n.fn, orig) || n.args.some((a) => chooses(a, orig));
    }
    if (n.kind === "match") return chooses(n.scrutinee, orig) || n.arms.some((a) => chooses((nodes[a] as NodeOf<"arm">).body, orig)) || (n.otherwise !== null && chooses(n.otherwise, orig));
    if (n.kind === "fold") return chooses(n.scrutinee, orig) || n.arms.some((a) => chooses((nodes[a] as NodeOf<"arm">).body, orig));
    return false;
  };

  // An arm of a handler: its case an operation of an effect.
  const opArm = (a: Id): boolean => {
    const e = info.owner.get((nodes[a] as NodeOf<"arm">).variant);
    const t = e ? nodes[(nodes[e] as NodeOf<"def">)?.body ?? ""] : undefined;
    return t?.kind === "typedef" && !!t.effect;
  };
  let curDef = "";
  // with state whose action chooses on a search's path (I583c, Ersagun
  // 12-12: each path its own state, from where it chose): the state is a
  // value along the path. get state reads it, put state names the next
  // one; a choice's paths each go on from the state it had there.
  const WITH_STATE = code.defs.find((d) => writtenAs(d) === PRELUDE_DEFS["with state"] && code.nodes[d]?.kind === "def");
  let state: Id | null = null;
  const statefulCall = (n: Node | undefined): boolean => isCall(n) && nodes[n.fn]?.kind === "ref" && ((nodes[n.fn] as NodeOf<"ref">).target === STATE_OPS.get || (nodes[n.fn] as NodeOf<"ref">).target === STATE_OPS.put);
  type K = (v: Id, sv: Id) => Id;
  // The code of `id` with the rest of the path `k`: what the search has
  // after, `sv` what it has before.
  function cps(id: Id, sv: Id, k: K, orig: Map<Id, Id>): Id {
    if (!chooses(id, orig)) return k(plain(id, orig), sv);
    const n = nodes[id];
    if (n.kind === "fold") throw new Left(`a fold on a search's path (in ${curDef})`);
    if (n.kind === "match") {
      if (n.arms.some((a) => opArm(a))) throw new Left("a handler on a search's path");
      return cps(n.scrutinee, sv, (v, s1) => {
        // The rest once, as a function each case's end calls.
        const x = binder("answer"), s2 = binder("so far");
        // Inside a with state, the state each case ends with goes on too.
        const at = state, st = at === null ? null : binder("state");
        if (st) state = st;
        const join = lambda(st ? [x, s2, st] : [x, s2], k(ref(x), s2));
        state = at;
        const end = (v2: Id, s3: Id) => call(ref(j), st ? [v2, ref(s3), ref(state!)] : [v2, ref(s3)]);
        let j: Id = "";
        return let_("rest", join, (jj) => {
          j = jj;
          const arms = n.arms.map((a) => {
            const m = nodes[a] as NodeOf<"arm">;
            const before = state;
            const body = cps(m.body, s1, end, orig);
            state = before;
            return { ...m, body } as Node;
          });
          for (const m of arms) nodes[m.id] = m;
          // The rest of the cases, and the name the value is given (`as`),
          // as any case.
          const before = state;
          const otherwise = n.otherwise === null ? null : cps(n.otherwise, s1, end, orig);
          state = before;
          const out = freshId();
          nodes[out] = { ...n, id: out, scrutinee: v, otherwise } as Node;
          return out;
        });
      }, orig);
    }
    if (!isCall(n)) throw new Left("a relation used on a search's path");
    const f = nodes[n.fn];
    if (f?.kind === "lambda") {
      // A let: its value, then its body.
      return args(n.args, sv, (vs, s1) => call(lambda(f.params, cps(f.body, s1, k, orig)), vs), orig);
    }
    if (f?.kind !== "ref") throw new Left("a function computed on a search's path");
    if (state !== null && f.target === STATE_OPS.get) return k(ref(state), sv);
    if (state !== null && f.target === STATE_OPS.put) return args(n.args, sv, ([v], s1) => let_("state", v, (b) => {
      const before = state;
      state = b;
      const out = k(ref(UNIT_V), s1);
      state = before;
      return out;
    }), orig);
    if (f.target === WITH_STATE && nodes[n.args[1]]?.kind === "lambda" && !(nodes[n.args[1]] as NodeOf<"lambda">).params.length && chooses((nodes[n.args[1]] as NodeOf<"lambda">).body, orig)) {
      const body = (nodes[n.args[1]] as NodeOf<"lambda">).body;
      return args([n.args[0]], sv, ([init], s1) => let_("state", init, (b) => {
        const outer = state;
        state = b;
        const out = cps(body, s1, (v, s2) => {
          const last = state!;
          state = outer;
          const r = k(call(ref(PAIR_V), [v, ref(last)]), s2);
          state = last;
          return r;
        }, orig);
        state = outer;
        return out;
      }), orig);
    }
    if (state !== null && (nodes[f.target]?.kind === "binder" || nodes[f.target]?.kind === "def") && rowHasState(nodes[f.target]?.kind === "def" ? info.schemes.get(f.target)?.type : typeOf(orig.get(n.fn) ?? n.fn))) throw new Left("a function using the state of a with state on a search's path");
    if (nodes[f.target]?.kind === "binder") {
      // A function given as a value, made to take where its answers go.
      return args(n.args, sv, (vs, s1) => { const x = binder("answer"), s2 = binder("so far"); return call(ref(f.target), [...vs, lambda([x, s2], k(ref(x), s2)), stopRef(), ref(s1)]); }, orig);
    }
    const target = nodes[f.target];
    if (f.target === S.oneOf) return args(n.args, sv, ([xs], s1) => { const x = binder("item"), s2 = binder("so far"); return call(ref(each()), [xs, lambda([x, s2], k(ref(x), s2)), stopRef(), ref(s1)]); }, orig);
    if (f.target === S.fail) return ref(sv);
    if (SEARCHES.includes(f.target)) throw new Left("a search whose thunk chooses on the path of another");
    if (!callChooses(n.fn, orig)) return args(n.args, sv, (vs, s1) => k(call(ref(f.target), vs), s1), orig);
    if (target?.kind === "def") {
      const v = version(f.target);
      return args(n.args, sv, (vs, s1) => { const x = binder("answer"), s2 = binder("so far"); return call(ref(v), [...vs, lambda([x, s2], k(ref(x), s2)), stopRef(), ref(s1)]); }, orig);
    }
    if (target?.kind === "builtin") {
      // At most one answer: asked through optional.
      return args(n.args, sv, (vs, s1) => {
        const a = binder("answer");
        return match(call(ref(S.optional), [lambda([], call(ref(f.target), vs))]), [arm(SOME, [a], k(ref(a), s1)), arm(NONE, [], ref(s1))]);
      }, orig);
    }
    throw new Left(`a function on a search's path that isn't a definition (${nodes[f.target]?.kind} ${names[f.target] ?? f.target} in ${curDef})`);
  }
  // Inputs in order, each that chooses before the call; one that doesn't,
  // before a later one that does, is named first so it runs once.
  function args(xs: Id[], sv: Id, then: (vs: Id[], sv: Id) => Id, orig: Map<Id, Id>): Id {
    const go = (i: Id[], done: Id[], s1: Id): Id => {
      if (!i.length) return then(done, s1);
      const [a, ...rest] = i;
      if (chooses(a, orig)) return cps(a, s1, (v, s2) => let_("input", v, (b) => go(rest, [...done, ref(b)], s2)), orig);
      if (rest.some((r) => chooses(r, orig))) return let_("input", plain(a, orig), (b) => go(rest, [...done, ref(b)], s1));
      return go(rest, [...done, plain(a, orig)], s1);
    };
    return go(xs, [], sv);
  }
  // The stop of the search the path is in: given down as an input.
  let currentStop: Id | null = null;
  const stopRef = () => { if (!currentStop) throw new Left("no stop"); return ref(currentStop); };

  // A definition on a search's path, as one taking k, stop and s.
  const versions = new Map<Id, Id>();
  const todo: (() => void)[] = [];
  function version(d: Id): Id {
    if (versions.has(d)) return versions.get(d)!;
    const lam = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""];
    if (lam?.kind !== "lambda") throw new Left(`${names[d] ?? d} chooses and isn't a function`);
    if (lam.results) throw new Left(`${names[d] ?? d} has results`);
    const c = freshId();
    versions.set(d, c);
    newNames[c] = `${names[d] ?? d} searched`;
    defs.push(c);
    todo.push(() => {
      curDef = names[d] ?? d;
      const orig = new Map<Id, Id>();
      const body = copy(lam.body, orig);
      const params = lam.params.map((p) => { const q = binder(names[p] ?? "x"); return q; });
      // The copy's body names the original params: rename them.
      const rename = new Map(lam.params.map((p, i) => [p, params[i]]));
      for (const x of subtree({ nodes, defs }, body)) { const m = nodes[x]; if (m.kind === "ref" && rename.has(m.target)) nodes[x] = { ...m, target: rename.get(m.target)! }; }
      const k = binder("k"), stop = binder("stop"), sv = binder("so far");
      const saved: Id | null = currentStop;
      currentStop = stop;
      const out = cps(body, sv, (v, s1) => call(ref(k), [v, ref(s1)]), orig);
      currentStop = saved;
      nodes[c] = { id: c, kind: "def", body: lambda([...params, k, stop, sv], out) } as Node;
    });
    return c;
  }
  function copy(root: Id, orig: Map<Id, Id>): Id {
    const inside = subtree(code, root);
    const fresh = new Map<Id, Id>();
    for (const id of inside) { const f = freshId(); fresh.set(id, f); orig.set(f, id); if (names[id]) newNames[f] = names[id]; }
    const mapOf = (x: Id) => fresh.get(x) ?? x;
    for (const id of inside) {
      const n = code.nodes[id];
      const m = JSON.parse(JSON.stringify(n), (key, val) => (typeof val === "string" && key !== "kind" && key !== "op" && fresh.has(val) ? fresh.get(val) : val));
      m.id = mapOf(id);
      nodes[m.id] = m;
    }
    return fresh.get(root)!;
  }

  // A search: its path given where answers go, whether it is done, and
  // what it starts with.
  function searchSite(x: Id, orig: Map<Id, Id>): Id {
    const n = nodes[x] as NodeOf<"call">;
    const fn = (nodes[n.fn] as NodeOf<"ref">).target;
    const t = nodes[n.args![0]];
    const path = (k: K, stopVal: Id, s0: Id): Id => {
      const stop = binder("stop"), sv = binder("so far");
      const saved: Id | null = currentStop;
      currentStop = stop;
      let body: Id;
      if (t.kind === "lambda" && !t.params.length) body = cps(t.body, sv, k, orig);
      else throw new Left("a search given a function made elsewhere");
      currentStop = saved;
      return call(lambda([stop], call(lambda([sv], body), [s0])), [stopVal]);
    };
    if (t.kind === "lambda" && pathKind(t.body, orig) !== "take") return id0(x, orig);
    const made = (): Id => {
      if (fn === S.all) return call(ref(reversed()), [path((v, s1) => call(ref(CONS), [v, ref(s1)]), never(), ref(NIL)), ref(NIL)]);
      if (fn === S.count) return path((v, s1) => call(lambda([binder("answer")], call(ref(INT_OPS.add), [ref(s1), int1()])), [v]), never(), int0());
      const got = path((v) => call(ref(SOME), [v]), isSome(), ref(NONE));
      if (fn === S.optional) return got;
      const a = binder("answer");
      return match(got, [arm(SOME, [a], ref(a)), arm(NONE, [], call(plain(n.args![1], orig), []))]);
    };
    // One search the pass can't take is left as written, to the targets'
    // own search, and the rest of the program still taken: what it made
    // for this one (nodes, copies of definitions, helpers) undone.
    const nodes0 = { ...nodes }, defs0 = defs.length, versions0 = new Set(versions.keys()), todo0 = todo.length;
    const each0 = eachDef, rev0 = revDef, stop0 = currentStop, def0 = curDef;
    try {
      const out = made();
      // The copies of definitions this search made, made now: one that
      // can't be taken leaves this search, not the program.
      while (todo.length > todo0) todo.splice(todo0, 1)[0]();
      found++;
      return out;
    } catch (e) {
      if (!(e instanceof Left)) throw e;
      if (debug()) console.error(`searches: one left in ${def0}: ${e.message}`);
      for (const k of Object.keys(nodes)) if (!(k in nodes0)) delete nodes[k];
      Object.assign(nodes, nodes0);
      defs.length = defs0;
      for (const k of [...versions.keys()]) if (!versions0.has(k)) versions.delete(k);
      todo.length = todo0;
      eachDef = each0; revDef = rev0; currentStop = stop0; curDef = def0;
      return x;
    }
  }
  // What a search's path does besides choosing. One that only computes,
  // runs on or aborts is left to each target's own search (on threads
  // where it can): "pure". One that also performs the program's own
  // effects that answer in place, or calls functions it is given, is
  // taken. One that waits, keeps state or performs anything else answered
  // later is left too: each target's own (with state as a cell, simulated).
  function pathKind(body: Id, orig: Map<Id, Id>): "pure" | "take" | "leave" {
    const seen = new Set<Id>();
    let kind: "pure" | "take" | "leave" = "pure";
    const later = laterOps({ nodes, defs } as Code);
    const inPlace = (e: Id) => {
      const t = nodes[(nodes[e] as NodeOf<"def">)?.body ?? ""] as NodeOf<"typedef"> | undefined;
      return !!t?.effect && t.variants.every((v) => { const op = nodes[v] as NodeOf<"variant">; return !!op.returns && !later.has(v); });
    };
    // State inside a with state on the path whose action chooses is a
    // value along it (I583c): taken.
    const stated = new Set<Id>();
    const walk = (root: Id) => {
      for (const y of subtree({ nodes, defs }, root)) {
        const w = nodes[y];
        if (isCall(w) && nodes[w.fn]?.kind === "ref" && (nodes[w.fn] as NodeOf<"ref">).target === WITH_STATE) {
          const a = nodes[w.args[1]];
          if (a?.kind === "lambda" && !a.params.length && chooses(a.body, orig)) for (const z of subtree({ nodes, defs }, a.body)) stated.add(z);
        }
      }
      for (const y of subtree({ nodes, defs }, root)) {
        if (kind === "leave") return;
        const m = nodes[y];
        if (m?.kind === "match" && m.arms.some((a) => opArm(a))) { kind = "leave"; return; }
        if (m?.kind === "call" && !isCall(m)) { kind = "leave"; return; }
        if (!isCall(m)) continue;
        const f = nodes[m.fn];
        if (f?.kind === "lambda") continue;
        const ft = typeOf(orig.get(m.fn) ?? m.fn), z = ft && s.resolve(ft);
        const row = z?.t === "fn" ? s.resolveRow(z.eff) : undefined;
        const effs = row ? row.effs.filter((e) => e !== CHOICE && e !== DIVERGE && e !== ABORT && !(e === STATE && stated.has(y))) : [];
        if (stated.has(y) && row?.effs.includes(STATE)) kind = "take";
        if (effs.some((e) => !inPlace(e))) { kind = "leave"; return; }
        if (effs.length) kind = "take";
        // A function value is taken only by the effects in its own row: a
        // row left open by the caller (a library definition's function
        // input, the Json readers') leaves the search to the targets,
        // which run it as written (a row the pass can't see filled).
        if (f?.kind !== "ref" || nodes[f.target]?.kind === "binder") continue;
        const t = nodes[f.target];
        if (f.target === WITH_STATE) continue;
        if (t?.kind === "def" && !seen.has(f.target)) { seen.add(f.target); const b = (t as NodeOf<"def">).body; if (b) walk(b); }
      }
    };
    walk(body);
    return kind;
  }
  // Code that doesn't choose where it runs, with the searches in it made
  // plain; on a search's path, the functions it makes that choose made to
  // take where their answers go too (off a path they are left: keep's test
  // stays a function the threads can run).
  function plain(id: Id, orig: Map<Id, Id>, onPath = true): Id {
    const n = nodes[id];
    if (!n) return id;
    if (isCall(n)) {
      const f = nodes[n.fn];
      if (f?.kind === "ref" && SEARCHES.includes(f.target)) return searchSite(id, orig);
      const bf = f?.kind === "ref" ? nodes[f.target] : undefined;
      const fn = f?.kind === "ref" && (bf?.kind === "def" || bf?.kind === "builtin" || bf?.kind === "variant") ? n.fn : plain(n.fn, orig, onPath);
      const xs = n.args.map((a) => plain(a, orig, onPath));
      if (bf?.kind === "builtin" && xs.some((a, i) => a !== n.args[i] && nodes[a]?.kind === "lambda" && rowHasChoice(typeOf(orig.get(n.args[i]) ?? n.args[i])))) throw new Left(`a builtin given a function that chooses (${f && (f as NodeOf<"ref">).target})`);
      nodes[id] = { ...n, fn, args: xs } as Node;
      return id;
    }
    if (n.kind === "lambda") {
      if (onPath && rowHasChoice(typeOf(orig.get(id) ?? id))) {
        const k = binder("k"), stop = binder("stop"), sv = binder("so far");
        const saved: Id | null = currentStop;
        currentStop = stop;
        const body = cps(n.body, sv, (v, s1) => call(ref(k), [v, ref(s1)]), orig);
        currentStop = saved;
        nodes[id] = { ...n, params: [...n.params, k, stop, sv], body } as Node;
        return id;
      }
      nodes[id] = { ...n, body: plain(n.body, orig, onPath) } as Node;
      return id;
    }
    if (n.kind === "ref") {
      const t = nodes[n.target];
      if (onPath && t?.kind === "def" && rowHasChoice(info.schemes.get(n.target)?.type)) nodes[id] = { ...n, target: version(n.target) };
      return id;
    }
    if (n.kind === "match" || n.kind === "fold") {
      const sc = plain(n.scrutinee, orig, onPath);
      for (const a of n.arms) { const m = nodes[a] as NodeOf<"arm">; nodes[a] = { ...m, body: plain(m.body, orig, onPath) } as Node; }
      const otherwise = n.kind === "match" && n.otherwise !== null ? plain(n.otherwise, orig, onPath) : null;
      nodes[id] = (n.kind === "match" ? { ...n, scrutinee: sc, otherwise } : { ...n, scrutinee: sc }) as Node;
      return id;
    }
    if (n.kind === "call") throw new Left("a relation used where a search is");
    return id;
  }

  // Every reached definition made plain: its searches, and its functions
  // that choose.
  let found = 0;
  for (const d of reached) {
    // One that chooses is reached only through its copy.
    if (rowHasChoice(info.schemes.get(d)?.type)) continue;
    curDef = names[d] ?? d;
    const def = nodes[d] as NodeOf<"def">;
    nodes[d] = { ...def, body: plain(def.body!, new Map(), false) } as Node;
  }
  while (todo.length) todo.shift()!();
  if (!found && !versions.size) return null;
  return { code: { nodes, defs }, names: newNames };

  function id0(x: Id, orig: Map<Id, Id>): Id { void orig; return x; }
  function never(): Id { const q = binder("so far"); return lambda([q], ref(FALSE)); }
  function isSome(): Id { const q = binder("so far"), a = binder("answer"); return lambda([q], match(ref(q), [arm(SOME, [a], ref(TRUE)), arm(NONE, [], ref(FALSE))])); }
  function int0(): Id { const id = freshId(); nodes[id] = { id, kind: "lit", value: 0 } as Node; return id; }
  function int1(): Id { const id = freshId(); nodes[id] = { id, kind: "lit", value: 1 } as Node; return id; }
}
