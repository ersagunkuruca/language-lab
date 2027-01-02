// Rests kept as values (effects step 4b, EFFECTS-ONE-FORM-2026-12-11.md):
// an effect whose cases take the rest and keep it, or call
// it before doing more (a generator's `item :: rest(unit)`, a scheduler's
// `parked(rest)`) becomes plain code, as handlers answering in place did in
// step 1 (evidence.ts) and searches in step 2 (searches.ts). The code a
// handler handles is written in continuation-passing style: it takes where
// its answer goes (`k`), and an operation performed is a call of its case
// given the operation's inputs and the rest, a function of the answer that
// goes on from there to k. A handler is its cases made into functions,
// given to the code it handles, whose k is the handler's finish; a case
// that doesn't name the rest gives its value to it. A function
// whose type says it may perform the effect takes the cases and a k after
// its own inputs, a copy of a definition so (`x rested`) where it is called.
//
// So a rest is a closure: kept in data or called later, as the
// evaluator runs it; no target needs a handler stack, a fiber or a copy of
// the stack for it. A rest runs once: one the case keeps is given a flag,
// and running it again stops the program (`once` below, I9036).
//
// An effect any of whose handlers or performs the pass can't take is left
// as it was, to each target's own (scalar.ts handleOps, fibers on C): a
// handler named or releasing, one of only some of its operations or of
// another effect's too, one performed outside every handler, inside
// another handler's code or a case, by a builtin, in a fold or a relation,
// or a definition given a function that performs it. The program after it
// is checked again; one that doesn't check is left too.
//
// On since effects step 4d3b: a
// handler of one effect inside another's answered wrong on WebAssembly
// and, once C's fibers went, on C (30 for 1060); through it, right.
//
// Prior art: Plotkin and Pretnar's handlers in CPS (Hillerström, Lindley,
// Atkey and Sivaramakrishnan, "Continuation passing style for effect
// handlers", FSCD 2017): a handler's cases and finish passed down as
// functions, a perform a call of its case with the rest. The flag of a
// rest that runs once is as OCaml 5's continuations have it, which raise
// Continuation_already_resumed (Sivaramakrishnan et al., PLDI 2021).

import { children, freshId, isBound, isCall, isUse, useKids, copyNodes, dependenciesOfAll, subtree, type Code, type Id, type Node, type NodeOf } from "../../ters/src/model.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { laterOps } from "../../ters/src/lang/later-ops.ts";
import { BOOL, FALSE, RELEASE_V, S, SIGS, TRUE } from "../../ters/src/lang/std.ts";
import { BUILTIN_EFFECTS, Subst, type Type } from "../../ters/src/lang/types.ts";
import { makeNodes } from "../../ters/src/lang/make-nodes.ts";
import { givenInOrder } from "../../ters/src/lang/ports.ts";
import { caseGiver, copier, namesEffect, typesOf } from "./effect-code.ts";
import { envSet } from "./zero-parts.ts";

type Names = Record<Id, string>;

// A rest kept as a value runs once (`once` below): whether it has run is a
// flag the program makes with the case, `rest flag()`, and `rest used(flag)`
// says whether it was set, and sets it. They are the compiler's own, not the
// library's: only the code made here has them, and SIGS doesn't list them
// (a hole's palette goes through what it lists). A flag's maker looks like a
// plain call and isn't one (each call is another flag), so hoist.ts and
// bake.ts ask ownFlag. Lowered in scalar.ts, to a record of one part.
export const REST_FLAG = "builtin.rest flag", REST_USED = "builtin.rest used", REST_FLAG_T = "builtin.rest flag type";
const own = (id: Id, value: (typeof SIGS)[Id]) => { Object.defineProperty(SIGS, id, { value }); };
own(REST_FLAG, (s) => ({ t: "fn", params: [], ret: { t: "con", id: REST_FLAG_T, args: [] }, eff: s.freshRow() }));
own(REST_USED, (s) => ({ t: "fn", params: [{ t: "con", id: REST_FLAG_T, args: [] }], ret: { t: "con", id: BOOL, args: [] }, eff: s.freshRow() }));
export const ownFlag = (target: Id) => target === REST_FLAG || target === REST_USED;

class Left extends Error {}
const debug = () => envSet("TERS_RESTS_DEBUG");

export function withRests(code: Code, info: Info, names: Names, roots: Id[]): { code: Code; info: Info; names: Names } {
  const tried = new Set<Id>();
  for (let round = 0; round < 8; round++) {
    const e = effectsKept(code, info, roots).find((x) => !tried.has(x));
    if (!e) break;
    tried.add(e);
    let next: { code: Code; names: Names } | null;
    try { next = passed(code, info, names, roots, e); } catch (x) {
      if (!(x instanceof Left)) throw x;
      if (debug()) console.error(`rests: ${names[e] ?? e} left: ${x.message}`);
      continue;
    }
    if (!next) continue;
    const checked = infer(next.code, next.names, undefined, info.options);
    if (checked.errors.length) {
      if (debug()) console.error(`rests: ${names[e] ?? e} doesn't check:`, checked.errors.slice(0, 3).map((p) => JSON.stringify(p).slice(0, 300)));
      continue;
    }
    if (debug()) console.error(`rests: ${names[e] ?? e} passed, defs ${code.defs.length} -> ${next.code.defs.length}`);
    ({ code, names } = next);
    info = checked;
  }
  return { code, info, names };
}

// The program's own effects handled where the roots reach, one of whose
// operations is answered later. The library's (together's, with state's)
// are step 4c's.
function effectsKept(code: Code, info: Info, roots: Id[]): Id[] {
  const reached = [...roots, ...dependenciesOfAll(code, roots)].filter((d) => code.nodes[d]?.kind === "def");
  const out = new Set<Id>();
  const later = laterOps(code);
  for (const d of reached) {
    const body = (code.nodes[d] as NodeOf<"def">).body;
    if (!body) continue;
    for (const x of subtree(code, body)) {
      const n = code.nodes[x];
      if (n.kind !== "arm") continue;
      const e = info.owner.get(n.variant);
      if (!e || BUILTIN_EFFECTS.includes(e) || e.startsWith("std.")) continue;
      const t = code.nodes[(code.nodes[e] as NodeOf<"def">)?.body ?? ""] as NodeOf<"typedef"> | undefined;
      if (!t?.effect) continue;
      const ops = t.variants.map((v) => code.nodes[v] as NodeOf<"variant">);
      if (ops.some((op) => !op.returns || !!op.params?.length) || !ops.some((op) => later.has(op.id))) continue;
      out.add(e);
    }
  }
  return [...out];
}

function passed(code: Code, info: Info, names: Names, roots: Id[], e: Id): { code: Code; names: Names } | null {
  const nodes: Record<Id, Node> = copyNodes(code.nodes);
  const defs = [...code.defs];
  const newNames: Names = { ...names };
  const s = info.subst;
  const ops = (code.nodes[(code.nodes[e] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants;
  const effName = names[e] ?? "effect";
  const reached = [...roots, ...dependenciesOfAll(code, roots)].filter((d) => code.nodes[d]?.kind === "def" && (code.nodes[d] as NodeOf<"def">).body);

  // What the pass can't take, anywhere the roots reach.
  for (const d of reached) {
    for (const x of subtree(code, (code.nodes[d] as NodeOf<"def">).body!)) {
      const n = code.nodes[x];
      if (n.kind === "match" && handles(n)) {
        if (n.name) throw new Left("a named handler");
        const vs = n.arms.map((a) => (code.nodes[a] as NodeOf<"arm">).variant);
        if (vs.includes(RELEASE_V)) throw new Left("a handler that releases");
        if (!ops.every((v) => vs.includes(v))) throw new Left("a handler of only some of its operations");
        if (!vs.every((v) => ops.includes(v))) throw new Left("a handler of it and of another effect");
        if (n.otherwise && code.nodes[n.otherwise]?.kind !== "lambda") throw new Left("a finish that isn't a function written there");
      }
      if (n.kind === "ref" && code.nodes[n.target]?.kind === "builtin") {
        const sig = SIGS[n.target]?.(new Subst());
        if (sig && namesEffect(sig, e)) throw new Left(`a builtin that performs it (${n.target})`);
      }
      if (n.kind === "tfun" && n.effects?.includes(e)) throw new Left("a written type that names it");
    }
  }
  function handles(n: NodeOf<"match">): boolean {
    return n.arms.some((a) => info.owner.get((code.nodes[a] as NodeOf<"arm">).variant) === e);
  }
  const typeOf = typesOf(info);
  // In a copy of a definition made for a call whose row has it through a
  // row variable the definition shares with a function it is given (`for
  // each(xs, (x) => yield(x))`), that variable, as its body was checked
  // (rho): what has it in its row performs it there.
  let rho: number | null = null;
  const rowHasE = (t: Type | undefined) => { if (!t) return false; const z = s.resolve(t); if (z.t !== "fn") return false; const r = s.resolveRow(z.eff); return r.effs.includes(e) || (rho !== null && r.tail === rho); };
  const schemeHasE = (t: Type | undefined) => { if (!t) return false; const z = s.resolve(t); return z.t === "fn" && s.resolveRow(z.eff).effs.includes(e); };
  const isOp = (id: Id) => { const n = nodes[id]; return n?.kind === "ref" && ops.includes(n.target) ? ops.indexOf(n.target) : -1; };
  const opArm = (a: Id): boolean => {
    const o = info.owner.get((nodes[a] as NodeOf<"arm">).variant);
    const t = o ? nodes[(nodes[o] as NodeOf<"def">)?.body ?? ""] : undefined;
    return t?.kind === "typedef" && !!t.effect;
  };

  const { binder, ref, call, lambda, let_ } = makeNodes(nodes, newNames);
  const copy = copier(code, names, { nodes, defs, names: newNames });
  const given = caseGiver(effName, { nodes, defs, names: newNames });
  const caseBinders = () => ops.map((op) => binder(`${names[op] ?? "operation"} case`));


  // A rest the case keeps (in data, given to a function, or in a function
  // made there), which nothing in the program shows is run only once: made
  // to stop the program when it is run again, as the evaluator does.
  //   once(rest, flag) = (answer) => rest(if rest used(flag) then stop with "…" else answer)
  // Called on the way of the case itself, the checker has seen to it.
  const onces = new Map<Id, Id>();
  const once = (op: Id): Id => {
    if (!onces.has(op)) {
      for (const [id, name] of [[REST_FLAG, "rest flag"], [REST_USED, "rest used"]]) if (!nodes[id]) { nodes[id] = { id, kind: "builtin", op: name } as Node; newNames[id] = name; }
      const d = freshId(), rest = binder("rest"), flag = binder("flag"), x = binder("answer");
      const why = freshId(), yes = freshId(), no = freshId(), pick = freshId();
      nodes[why] = { id: why, kind: "lit", value: `the rest of ${names[op] ?? "the operation"} was resumed a second time: a rest runs once` } as Node;
      nodes[yes] = { id: yes, kind: "arm", variant: TRUE, binds: [], results: [], body: call(ref(S.stop), [why]) } as Node;
      nodes[no] = { id: no, kind: "arm", variant: FALSE, binds: [], results: [], body: ref(x) } as Node;
      nodes[pick] = { id: pick, kind: "match", scrutinee: call(ref(REST_USED), [ref(flag)]), arms: [yes, no], otherwise: null } as Node;
      nodes[d] = { id: d, kind: "def", body: lambda([rest, flag], lambda([x], call(ref(rest), [pick]))) } as Node;
      defs.push(d);
      newNames[d] = `${names[op] ?? "operation"} rest once`;
      onces.set(op, d);
    }
    return onces.get(op)!;
  };
  // Whether the case keeps its rest: names it other than to call it, or
  // calls it in a function made there (not a let), a fold's case or a case
  // of another handler, each of which may run many times.
  const keepsRest = (body: Id, rest: Id): boolean => {
    const walk = (id: Id, many: boolean): boolean => {
      const n = code.nodes[id];
      if (!n) return false;
      if (n.kind === "ref") return n.target === rest;
      if (isCall(n)) {
        const f = code.nodes[n.fn];
        if (f?.kind === "ref" && f.target === rest ? many : f?.kind === "lambda" ? walk(f.body, many) : walk(n.fn, many)) return true;
        return n.args.some((a) => walk(a, many));
      }
      if (n.kind === "match" && !n.arms.some((a) => opArm(a))) return walk(n.scrutinee, many) || n.arms.some((a) => walk((code.nodes[a] as NodeOf<"arm">).body, many)) || (n.otherwise !== null && walk(n.otherwise, many));
      return children(n).some((x) => walk(x, true));
    };
    return walk(body, false);
  };

  // Does a call of fn perform it by itself? Only a definition whose own
  // row has it, a function value whose type's row has it, or the
  // operation. A definition given a function that performs it, its own row
  // open, is left.
  function callPerforms(fn: Id, orig: Map<Id, Id>): boolean {
    if (isOp(fn) >= 0) return true;
    // A case's rest: made here, going on to the handler's k, it takes no
    // cases (its type's row is the handler's, which may have it from a
    // handler of it outside).
    if (restOf(fn, orig)) return false;
    const at = typeOf(orig.get(fn) ?? fn);
    if (!rowHasE(at)) return false;
    const f = nodes[fn];
    if (f?.kind !== "ref") return true;
    const t = nodes[f.target];
    if (t?.kind === "variant") return false;
    if (t?.kind === "binder") return true;
    // A record's part read, or an interface's operation: the row at the
    // call is the caller's, so only a function it is given can perform it.
    if (t?.kind === "field") {
      const z = s.resolve(at!);
      if (z.t === "fn" && z.params.some(rowHasE)) throw new Left("an interface's operation given a function that performs it");
      return false;
    }
    const declared = t?.kind === "builtin" ? SIGS[f.target]?.(new Subst()) : t?.kind === "def" ? info.schemes.get(f.target)?.type : undefined;
    if (!declared) throw new Left(`a ${t?.kind} that performs it`);
    const sub = t?.kind === "builtin" ? new Subst() : s;
    const z = sub.resolve(declared);
    if (z.t !== "fn") throw new Left(`${names[f.target] ?? f.target} performs it and isn't a function`);
    const r = sub.resolveRow(z.eff);
    if (r.effs.includes(e)) return true;
    // A row variable only the caller's row fills (print's, a pure
    // definition's) doesn't; one shared with a function it is given does.
    const inParams = (x: Type): boolean => { const y = sub.resolve(x); if (y.t === "con") return y.args.some(inParams); if (y.t !== "fn") return false; const ry = sub.resolveRow(y.eff); return (r.tail !== null && ry.tail === r.tail) || y.params.some(inParams) || inParams(y.ret); };
    if (!z.params.some(inParams)) return false;
    if (t?.kind === "builtin") throw new Left(`a builtin given a function that performs it (${f.target})`);
    return true;
  }
  const restBinders = new Set<Id>();
  for (const d of reached) for (const x of subtree(code, (code.nodes[d] as NodeOf<"def">).body!)) {
    const n = code.nodes[x];
    if (n.kind !== "arm" || !ops.includes(n.variant)) continue;
    if (n.binds.length === (code.nodes[n.variant] as NodeOf<"variant">).fields.length + 1) restBinders.add(n.binds[n.binds.length - 1]);
  }
  const restOf = (fn: Id, orig: Map<Id, Id>) => { const f = nodes[fn]; if (f?.kind !== "ref") return false; return restBinders.has(f.target) || restBinders.has(orig.get(f.target) ?? f.target); };
  // Does evaluating id perform it? A lambda is not entered unless applied
  // where it is written (a let); a handler of it performs it only from its
  // cases or finish, which is left.
  const performs = (id: Id, orig: Map<Id, Id>): boolean => {
    const n = nodes[id];
    if (!n) return false;
    if (n.kind === "lambda") return false;
    if (isUse(n)) return rowHasE(typeOf(orig.get(n.fn) ?? n.fn)) || useKids(n).some((x) => performs(x, orig));
    if (isCall(n)) {
      const f = nodes[n.fn];
      if (f?.kind === "lambda") return performs(f.body, orig) || n.args.some((a) => performs(a, orig));
      return callPerforms(n.fn, orig) || performs(n.fn, orig) || n.args.some((a) => performs(a, orig));
    }
    if (n.kind === "match" && n.arms.some((a) => info.owner.get((nodes[a] as NodeOf<"arm">).variant) === e)) return false;
    if (n.kind === "match") return performs(n.scrutinee, orig) || n.arms.some((a) => performs((nodes[a] as NodeOf<"arm">).body, orig)) || (n.otherwise !== null && performs(n.otherwise, orig));
    if (n.kind === "fold") return performs(n.scrutinee, orig) || n.arms.some((a) => performs((nodes[a] as NodeOf<"arm">).body, orig));
    return false;
  };

  // The cases of the handler the code is in, given down as inputs.
  let cases: Id[] | null = null;
  const casesRefs = () => { if (!cases) throw new Left("performed outside every handler"); return cases.map(ref); };
  let curDef = "";
  type K = (v: Id) => Id;
  // k as a function: `answer => k(answer)`, or k itself where it is one.
  const asFn = (k: K): Id => {
    const x = binder("answer");
    const body = k(ref(x));
    const b = nodes[body];
    if (isCall(b) && b.args.length === 1 && nodes[b.args[0]]?.kind === "ref" && (nodes[b.args[0]] as NodeOf<"ref">).target === x && nodes[b.fn]?.kind === "ref" && nodes[(nodes[b.fn] as NodeOf<"ref">).target]?.kind === "binder") return b.fn;
    return lambda([x], body);
  };
  // The code of id with the rest of it, k.
  function cps(id: Id, k: K, orig: Map<Id, Id>): Id {
    if (!performs(id, orig)) return k(plain(id, orig));
    const n = nodes[id];
    if (n.kind === "fold") throw new Left(`a fold that performs it (in ${curDef})`);
    if (n.kind === "match") {
      if (n.arms.some((a) => opArm(a))) throw new Left("another effect's handler whose code performs it");
      return cps(n.scrutinee, (v) => {
        // The rest once, as a function each case's end calls.
        const join = asFn(k);
        return let_("rest", join, (j) => {
          const end = (v2: Id) => call(ref(j), [v2]);
          for (const a of n.arms) { const m = nodes[a] as NodeOf<"arm">; nodes[a] = { ...m, body: cps(m.body, end, orig) } as Node; }
          const otherwise = n.otherwise === null ? null : cps(n.otherwise, end, orig);
          const out = freshId();
          nodes[out] = { ...n, id: out, scrutinee: v, otherwise } as Node;
          return out;
        });
      }, orig);
    }
    // A use's given ports are worked out first, in port order (SPEC §7.2b),
    // so they may perform it, and so may the body of one that binds its
    // found ports; what is solved can't (I2097).
    if (isUse(n)) {
      if (rowHasE(typeOf(orig.get(n.fn) ?? n.fn))) throw new Left(`a relation that performs it (in ${curDef})`);
      const ports = givenInOrder({ nodes, defs }, n);
      return args(ports.map((p) => n.given[p]), (vs) => {
        const given = Object.fromEntries(ports.map((p, i) => [p, vs[i]]));
        nodes[id] = (isBound(n) ? { ...n, given, body: cps(n.body, k, orig) } : { ...n, given }) as Node;
        return isBound(n) ? id : k(id);
      }, orig);
    }
    if (!isCall(n)) throw new Left(`a ${n.kind} that performs it (in ${curDef})`);
    const f = nodes[n.fn];
    // A let: its value, then its body.
    if (f?.kind === "lambda") return args(n.args, (vs) => call(lambda(f.params, cps(f.body, k, orig)), vs), orig);
    const i = isOp(n.fn);
    if (i >= 0) return args(n.args, (vs) => { const cs = casesRefs(); return call(cs[i], [...vs, asFn(k)]); }, orig);
    if (f?.kind !== "ref") throw new Left(`a function computed where it is performed (in ${curDef})`);
    // `and` and `or` run their second side only when the first asks for it
    // (SPEC §5.1): an if, so what the second performs isn't performed
    // otherwise (I2094).
    if ((f.target === S.and || f.target === S.or) && performs(n.args[1], orig)) {
      const or = f.target === S.or;
      return cps(n.args[0], (v) => let_("rest", asFn(k), (j) => {
        const end = (v2: Id) => call(ref(j), [v2]);
        const yes = freshId(), no = freshId(), out = freshId();
        nodes[yes] = { id: yes, kind: "arm", variant: TRUE, binds: [], results: [], body: or ? end(ref(TRUE)) : cps(n.args[1], end, orig) } as Node;
        nodes[no] = { id: no, kind: "arm", variant: FALSE, binds: [], results: [], body: or ? cps(n.args[1], end, orig) : end(ref(FALSE)) } as Node;
        nodes[out] = { id: out, kind: "match", scrutinee: v, arms: [yes, no], otherwise: null } as Node;
        return out;
      }), orig);
    }
    if (!callPerforms(n.fn, orig)) return args(n.args, (vs) => k(call(ref(f.target), vs)), orig);
    const t = nodes[f.target];
    if (t?.kind === "binder") return args(n.args, (vs) => call(ref(f.target), [...vs, ...casesRefs(), asFn(k)]), orig);
    if (t?.kind === "def") { const v = version(f.target); return args(n.args, (vs) => call(ref(v), [...vs, ...casesRefs(), asFn(k)]), orig); }
    throw new Left(`a ${t?.kind} that performs it (in ${curDef})`);
  }
  // Inputs in order, each that performs before the call; one that doesn't,
  // before a later one that does, is named first so it runs first.
  function args(xs: Id[], then: (vs: Id[]) => Id, orig: Map<Id, Id>): Id {
    const go = (i: Id[], done: Id[]): Id => {
      if (!i.length) return then(done);
      const [a, ...rest] = i;
      if (performs(a, orig)) return cps(a, (v) => let_("input", v, (b) => go(rest, [...done, ref(b)])), orig);
      if (rest.some((r) => performs(r, orig))) return let_("input", plain(a, orig), (b) => go(rest, [...done, ref(b)]));
      return go(rest, [...done, plain(a, orig)]);
    };
    return go(xs, []);
  }

  // A handler: its cases made functions (each given the rest, one made
  // for a case that doesn't name it), the code it handles given them, its
  // finish that code's k.
  function handlerSite(id: Id, orig: Map<Id, Id>): Id {
    const n = nodes[id] as NodeOf<"match">;
    const arms = ops.map((op) => n.arms.map((a) => nodes[a] as NodeOf<"arm">).find((a) => a.variant === op)!);
    if (arms.some((a) => performs(a.body, orig))) throw new Left("a case that performs it");
    const made = arms.map((a, j) => {
      const op = nodes[ops[j]] as NodeOf<"variant">;
      // A case that doesn't name the rest answers the operation at once:
      // the rest given its value.
      if (a.binds.length === op.fields.length) { const r = binder("rest"); return lambda([...a.binds, r], call(ref(r), [plain(a.body, orig)])); }
      const rest = a.binds[a.binds.length - 1];
      if (!keepsRest(orig.get(a.body) ?? a.body, orig.get(rest) ?? rest)) return lambda(a.binds, plain(a.body, orig));
      // The case's own name for it is the one that runs once.
      const given = binder("rest"), body = plain(a.body, orig);
      return lambda([...a.binds.slice(0, -1), given], let_("flag", call(ref(REST_FLAG), []), (flag) => call(lambda([rest], body), [call(ref(once(ops[j])), [ref(given), ref(flag)])])));
    });
    let finish: Id | null = null;
    if (n.otherwise) {
      const fin = nodes[n.otherwise] as NodeOf<"lambda">;
      if (performs(fin.body, orig)) throw new Left("a finish that performs it");
      finish = plain(n.otherwise, orig);
    }
    const outer = cases;
    const mine = caseBinders();
    cases = mine;
    const body = cps(n.scrutinee, (v) => (finish ? call(finish, [v]) : v), orig);
    cases = outer;
    found++;
    return given(lambda(mine, body), made);
  }

  // A definition that performs it, as one taking the cases and k.
  const versions = new Map<Id, Id>();
  const todo: (() => void)[] = [];
  function version(d: Id): Id {
    if (versions.has(d)) return versions.get(d)!;
    const lam = code.nodes[(code.nodes[d] as NodeOf<"def">).body ?? ""];
    if (lam?.kind !== "lambda") throw new Left(`${names[d] ?? d} performs it and isn't a function`);
    if (lam.results) throw new Left(`${names[d] ?? d} has results`);
    const c = freshId();
    versions.set(d, c);
    newNames[c] = `${names[d] ?? d} rested`;
    defs.push(c);
    todo.push(() => {
      curDef = names[d] ?? d;
      const orig = new Map<Id, Id>();
      const l = copy((code.nodes[d] as NodeOf<"def">).body!, orig);
      const m = nodes[l] as NodeOf<"lambda">;
      const mine = caseBinders(), k = binder("k");
      const outer = cases, outerRho = rho;
      cases = mine;
      const bt = typeOf((code.nodes[d] as NodeOf<"def">).body!), bz = bt && s.resolve(bt);
      rho = bz?.t === "fn" ? s.resolveRow(bz.eff).tail : null;
      const body = cps(m.body, (v) => call(ref(k), [v]), orig);
      cases = outer;
      rho = outerRho;
      nodes[c] = { id: c, kind: "def", body: lambda([...m.params, ...mine, k], body) } as Node;
    });
    return c;
  }

  // Code that doesn't perform it where it runs: its handlers of it made
  // plain, its functions that perform it made to take the cases and k, a
  // definition that does named by its copy.
  function plain(id: Id, orig: Map<Id, Id>): Id {
    const n = nodes[id];
    if (!n) return id;
    if (n.kind === "match" && n.arms.some((a) => info.owner.get((nodes[a] as NodeOf<"arm">).variant) === e)) return handlerSite(id, orig);
    if (isCall(n)) {
      if (isOp(n.fn) >= 0) throw new Left("performed outside every handler");
      const f = nodes[n.fn];
      const bf = f?.kind === "ref" ? nodes[f.target] : undefined;
      if (bf?.kind === "def" && schemeHasE(info.schemes.get(f!.kind === "ref" ? f.target : "")?.type)) throw new Left("a definition that performs it called outside every handler");
      if (f?.kind === "ref" && bf?.kind === "binder" && !restOf(n.fn, orig) && rowHasE(typeOf(orig.get(n.fn) ?? n.fn))) throw new Left("a function that performs it called outside every handler");
      const fn = f?.kind === "ref" && (bf?.kind === "def" || bf?.kind === "builtin" || bf?.kind === "variant") ? n.fn : plain(n.fn, orig);
      const xs = n.args.map((a) => plain(a, orig));
      if (bf?.kind === "builtin" && n.args.some((a) => rowHasE(typeOf(orig.get(a) ?? a)))) throw new Left(`a builtin given a function that performs it (${(f as NodeOf<"ref">).target})`);
      nodes[id] = { ...n, fn, args: xs } as Node;
      return id;
    }
    if (n.kind === "lambda") {
      if (rowHasE(typeOf(orig.get(id) ?? id))) {
        if (n.results) throw new Left("a function with results that performs it");
        const mine = caseBinders(), k = binder("k");
        const outer = cases;
        cases = mine;
        const body = cps(n.body, (v) => call(ref(k), [v]), orig);
        cases = outer;
        nodes[id] = { ...n, params: [...n.params, ...mine, k], body } as Node;
        return id;
      }
      nodes[id] = { ...n, body: plain(n.body, orig) } as Node;
      return id;
    }
    if (n.kind === "ref") {
      const t = nodes[n.target];
      if (ops.includes(n.target)) throw new Left("an operation given as a value");
      if (t?.kind === "def" && schemeHasE(info.schemes.get(n.target)?.type)) nodes[id] = { ...n, target: version(n.target) };
      return id;
    }
    if (n.kind === "match" || n.kind === "fold") {
      const sc = plain(n.scrutinee, orig);
      for (const a of n.arms) { const m = nodes[a] as NodeOf<"arm">; nodes[a] = { ...m, body: plain(m.body, orig) } as Node; }
      const otherwise = n.kind === "match" && n.otherwise !== null ? plain(n.otherwise, orig) : null;
      nodes[id] = (n.kind === "match" ? { ...n, scrutinee: sc, otherwise } : { ...n, scrutinee: sc }) as Node;
      return id;
    }
    if (isUse(n)) {
      if (rowHasE(typeOf(orig.get(n.fn) ?? n.fn))) throw new Left("a relation that performs it");
      const given = Object.fromEntries(Object.entries(n.given).map(([p, x]) => [p, plain(x, orig)]));
      nodes[id] = (isBound(n) ? { ...n, given, body: plain(n.body, orig) } : { ...n, given }) as Node;
    }
    return id;
  }

  let found = 0;
  for (const d of reached) {
    // One that performs it is reached only through its copy.
    if (schemeHasE(info.schemes.get(d)?.type)) continue;
    curDef = names[d] ?? d;
    const def = nodes[d] as NodeOf<"def">;
    nodes[d] = { ...def, body: plain(def.body!, new Map()) } as Node;
  }
  while (todo.length) todo.shift()!();
  if (!found) return null;
  return { code: { nodes, defs }, names: newNames };
}
