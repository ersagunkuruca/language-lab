// Handlers passed as values (effects step 1, EFFECTS-ONE-FORM-2026-12-11.md):
// an effect whose every handler answers in place becomes functions passed
// down. A handler is its cases made into functions, one an operation, given
// to the code it handles; an operation performed is a call of the case it
// was given; and a function whose type says it may perform the effect takes
// the cases as more inputs, after its own, from whoever calls it. So the
// handler a perform reaches is the one around the call, as before (a
// function made under one handler and called under another performs to the
// second), and a case's own operations go to the handler outside it, since
// the case is made where the handler is.
//
// A definition used where its type's row variable stands for rows with the
// effect is copied for those uses: one copy a set of such variables. Where
// nothing it reaches mentions the effect, the definition is used as it is.
// Operations performed outside every handler (main's) still go to the
// world: main makes cases that perform them.
//
// The program after it is checked again, and an effect it can't take is
// left as it was, on the handler stacks of each target (scalar.ts
// handleOps), as is an effect any of whose cases takes the rest (later),
// never answers (Abort-like), is named (L213b), releases (L213a), or one a
// builtin performs or a written type names.
//
// Prior art: Xie and Leijen, "Generalized evidence passing for effect
// handlers" (ICFP 2021), as Koka compiles handlers: each perform calls the
// handler it was given. Here it is a rewrite of the program, checked
// again, so JavaScript, C and WebAssembly all take the same.

import { readBody } from "../../ters/src/lang/bodies-read.ts";
import { freshId, isCall, nodesOfKind, children, copyNodes, mapIds, dependenciesOfAll, subtree, type Code, type Id, type Node, type NodeOf } from "../../ters/src/model.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { laterOps } from "../../ters/src/lang/later-ops.ts";
import { RELEASE_V, SIGS } from "../../ters/src/lang/std.ts";
import { BUILTIN_EFFECTS, CHOICE, DIVERGE, Subst, type Type } from "../../ters/src/lang/types.ts";
import { envSet } from "./zero-parts.ts";
import { withRests } from "./rests.ts";

type Names = Record<Id, string>;
class Left extends Error {}
const debug = () => envSet("TERS_EVIDENCE_DEBUG");

// Each effect it can take, a round at a time, checked again after each.
export function withEvidence(code: Code, info: Info, names: Names, roots: Id[]): { code: Code; info: Info; names: Names } {
  const tail = tailAnswered(code, info, names);
  if (tail) {
    const checked = infer(tail, names, undefined, info.options);
    if (checked.errors.length) { if (debug()) console.error("evidence: cases calling the rest last don't check"); }
    else { code = tail; info = checked; }
  }
  // Effects whose cases keep the rest, made plain code first (rests.ts,
  // step 4b, default since 4d3b): the code they handle may then pass the
  // others' cases.
  ({ code, info, names } = withRests(code, info, names, roots));
  const tried = new Set<Id>();
  for (let round = 0; round < 8; round++) {
    const e = effectsTaken(code, info, roots).find((x) => !tried.has(x));
    if (!e) break;
    tried.add(e);
    let next: { code: Code; names: Names };
    try { next = passed(code, info, names, roots, e); } catch (x) {
      if (!(x instanceof Left)) throw x;
      if (debug()) console.error(`evidence: ${names[e] ?? e} left: ${x.message}`);
      continue;
    }
    const checked = infer(next.code, next.names, undefined, info.options);
    if (checked.errors.length) {
      if (debug()) console.error(`evidence: ${names[e] ?? e} doesn't check:`, checked.errors.slice(0, 3).map((p) => JSON.stringify(p).slice(0, 300)));
      if (debug()) for (const p of checked.errors.slice(0, 2)) { const at = (p as { id?: Id }).id; const d = at && next.code.defs.find((x) => next.code.nodes[x]?.kind === "def" && (next.code.nodes[x] as NodeOf<"def">).body && subtree(next.code, (next.code.nodes[x] as NodeOf<"def">).body!).includes(at)); if (d) console.error(`  in ${next.names[d] ?? d}: ${shown(next.code, next.names, (next.code.nodes[d] as NodeOf<"def">).body!, at)}`); }
      continue;
    }
    if (debug()) console.error(`evidence: ${names[e] ?? e} passed, defs ${code.defs.length} -> ${next.code.defs.length}`);
    ({ code, names } = next);
    info = checked;
  }
  return { code, info, names };
}

// A case that ends calling the rest, once, and keeps no other hold of it
// answers in place: `tell(x) with rest → rest(unit)` is `tell(x) → unit`.
// What it does before (lets, calls, its own performs) runs where it ran:
// a case is made where its handler is, so its performs go to the handlers
// outside, as a case taking the rest's did. Every case of an operation
// answered later that is so becomes a case that answers, and the operation
// one answered at once, so evidence passing takes it (I833: compiled
// JavaScript and WASI ran out of stack calling a thousand rests). As
// Koka's tail-resumptive `ctl` is compiled as a `fun`.
function tailAnswered(code: Code, info: Info, names: Names): Code | null {
  const later = laterOps(code);
  if (!later.size) return null;
  const arms = new Map<Id, NodeOf<"arm">[]>();
  for (const n of nodesOfKind(code, "arm")) {
    if (later.has(n.variant)) { const xs = arms.get(n.variant) ?? []; xs.push(n); arms.set(n.variant, xs); }
  }
  // A case of the library's own effects (together's start branch, whose
  // start timer case answers with the world's timer) may only let and call
  // what performs nothing: those cases are kept with their rests, which
  // heap copies make flat on JavaScript (I815).
  const pureCall = (c: Node & { kind: "call" }): boolean => {
    const f = code.nodes[c.fn];
    if (f?.kind === "lambda") return true;
    if (f?.kind !== "ref") return false;
    const t = code.nodes[f.target];
    if (t?.kind === "variant") return !info.owner.get(f.target) || !(code.nodes[(code.nodes[info.owner.get(f.target)!] as NodeOf<"def">)?.body ?? ""] as NodeOf<"typedef"> | undefined)?.effect;
    const s = t?.kind === "builtin" ? SIGS[f.target]?.(new Subst()) : t?.kind === "def" ? info.schemes.get(f.target)?.type : undefined;
    if (s?.t !== "fn") return false;
    const z = info.subst.resolve(s);
    if (z.t !== "fn") return false;
    const effs = (t?.kind === "builtin" ? z.eff : info.subst.resolveRow(z.eff));
    // An open row with no function given performs nothing of its own; a
    // Diverge's stop ends the program wherever the case runs.
    return effs.effs.every((x) => x === DIVERGE) && !z.params.some((p) => info.subst.resolve(p).t === "fn");
  };
  // The calls of the rest the case ends with, under its lets and in each
  // arm of a match (an if) that isn't a handler, if every way ends so.
  const isOp = (variant: Id) => { const e = info.owner.get(variant); return !!e && !!(code.nodes[(code.nodes[e] as NodeOf<"def">)?.body ?? ""] as NodeOf<"typedef"> | undefined)?.effect; };
  const tailsOf = (body: Id, rest: Id): Id[] | null => {
    const n = code.nodes[body];
    if (n?.kind === "match") {
      if (n.name || !n.arms.length || n.arms.some((a) => isOp((code.nodes[a] as NodeOf<"arm">).variant))) return null;
      const ways = [...n.arms.map((a) => (code.nodes[a] as NodeOf<"arm">).body), ...(n.otherwise ? [n.otherwise] : [])];
      const out: Id[] = [];
      for (const w of ways) { const t = tailsOf(w, rest); if (!t) return null; out.push(...t); }
      return out;
    }
    if (!isCall(n) || !n.args || n.given) return null;
    const f = code.nodes[n.fn];
    if (f?.kind === "ref" && f.target === rest) return n.args.length === 1 ? [body] : null;
    if (f?.kind === "lambda" && f.params.length === n.args.length) return tailsOf(f.body, rest);
    return null;
  };
  const taken: [NodeOf<"arm">, Id[]][] = [];
  const ops: Id[] = [];
  for (const [v, xs] of arms) {
    const op = code.nodes[v] as NodeOf<"variant">;
    const e = info.owner.get(v);
    if (!e || BUILTIN_EFFECTS.includes(e) || !op.returns || op.params?.length) continue;
    const these: [NodeOf<"arm">, Id[]][] = [];
    const ok = xs.every((a) => {
      if (a.binds.length !== op.fields.length + 1) return false;
      const rest = a.binds[a.binds.length - 1];
      const at = tailsOf(a.body, rest);
      if (!at) return false;
      // The library's own cases go only through lets (I833's rule).
      if (v.startsWith("std.") && (at.length !== 1 || code.nodes[a.body]?.kind === "match")) return false;
      const fns = new Set(at.map((t) => (code.nodes[t] as NodeOf<"call">).fn));
      for (const x of subtree(code, a.body)) {
        const n = code.nodes[x];
        if (n.kind === "ref" && n.target === rest && !fns.has(x)) return false;
        if (n.kind === "fold") return false;
        if (v.startsWith("std.") && (n.kind === "match" || (isCall(n) && !at.includes(x) && (n.given || !pureCall(n as Node & { kind: "call" }))))) return false;
      }
      these.push([a, at]);
      return true;
    });
    if (!ok || !these.length) continue;
    taken.push(...these);
    ops.push(v);
  }
  if (!ops.length) return null;
  const nodes: Record<Id, Node> = copyNodes(code.nodes);
  for (const v of ops) { const { later: _, ...op } = nodes[v] as NodeOf<"variant">; nodes[v] = op; }
  for (const [a, ats] of taken) {
    nodes[a.id] = { ...a, binds: a.binds.slice(0, -1) };
    for (const at of ats) {
      const value = (code.nodes[at] as NodeOf<"call">).args![0];
      nodes[at] = { ...code.nodes[value], id: at } as Node;
    }
  }
  if (debug()) console.error(`evidence: cases calling the rest last answer in place: ${ops.map((v) => names[v] ?? v).join(", ")}`);
  return { ...code, nodes };
}

// The effects some handler the roots reach handles, each of whose
// operations answers in place.
function effectsTaken(code: Code, info: Info, roots: Id[]): Id[] {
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
      if (!e || BUILTIN_EFFECTS.includes(e)) continue;
      const t = code.nodes[(code.nodes[e] as NodeOf<"def">)?.body ?? ""] as NodeOf<"typedef"> | undefined;
      if (!t?.effect || t.variants.some((v) => { const op = code.nodes[v] as NodeOf<"variant">; return !op.returns || later.has(v) || !!op.params?.length; })) continue;
      out.add(e);
    }
  }
  return [...out];
}

function passed(code: Code, info: Info, names: Names, roots: Id[], e: Id): { code: Code; names: Names } {
  const nodes: Record<Id, Node> = copyNodes(code.nodes);
  const defs = [...code.defs];
  const newNames: Names = { ...names };
  const s = info.subst;
  const ops = (code.nodes[(code.nodes[e] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants;
  const effName = names[e] ?? "effect";
  const reached = new Set([...roots, ...dependenciesOfAll(code, roots)].filter((d) => code.nodes[d]?.kind === "def" && (code.nodes[d] as NodeOf<"def">).body));
  // What the program can't have for this effect.
  for (const d of reached) {
    for (const x of subtree(code, (code.nodes[d] as NodeOf<"def">).body!)) {
      const n = code.nodes[x];
      if (n.kind === "match" && handles(n)) {
        if (n.name) throw new Left("a named handler");
        const vs = n.arms.map((a) => (code.nodes[a] as NodeOf<"arm">).variant);
        if (vs.includes(RELEASE_V)) throw new Left("a handler that releases");
        if (!ops.every((v) => vs.includes(v))) throw new Left("a handler of only some of its operations");
        if (!vs.every((v) => ops.includes(v))) throw new Left("a handler of it and of another effect");
      }
      if (n.kind === "ref" && code.nodes[n.target]?.kind === "builtin") {
        const sig = SIGS[n.target]?.(new Subst());
        if (sig && named(sig)) throw new Left(`a builtin that performs it (${n.target})`);
      }
      if (n.kind === "tfun" && n.effects?.includes(e)) throw new Left("a written type that names it");
    }
  }
  // A builtin's own type (its variables its own) naming the effect.
  function named(t: Type): boolean {
    if (t.t === "con") return t.args.some(named);
    if (t.t !== "fn") return false;
    return t.eff.effs.includes(e) || t.params.some(named) || named(t.ret);
  }
  function handles(n: NodeOf<"match">): boolean {
    return n.arms.some((a) => info.owner.get((code.nodes[a] as NodeOf<"arm">).variant) === e);
  }
  // A function type whose row has the effect, or a variable of σ.
  function carries(t: Type | undefined, σ: Set<number>): boolean {
    if (!t) return false;
    const z = s.resolve(t);
    if (z.t !== "fn") return false;
    const r = s.resolveRow(z.eff);
    return r.effs.includes(e) || (r.tail !== null && σ.has(r.tail));
  }
  // Anywhere in the type.
  function mentions(t: Type, σ: Set<number>): boolean {
    const z = s.resolve(t);
    if (z.t === "con") return z.args.some((a) => mentions(a, σ));
    if (z.t !== "fn") return false;
    const r = s.resolveRow(z.eff);
    if (r.effs.includes(e) || (r.tail !== null && σ.has(r.tail))) return true;
    return z.params.some((p) => mentions(p, σ)) || mentions(z.ret, σ);
  }
  // The variables of d's scheme that stand for rows with the effect where
  // its type is `at`, under the caller's σ.
  function instance(d: Id, at: Type | undefined, σ: Set<number>): Set<number> {
    const out = new Set<number>();
    const sc = info.schemes.get(d);
    if (!sc || !at) return out;
    const walk = (a: Type, b: Type) => {
      a = s.resolve(a); b = s.resolve(b);
      if (a.t === "con" && b.t === "con" && a.id === b.id && a.args.length === b.args.length) a.args.forEach((x, i) => walk(x, b.args[i]));
      if (a.t !== "fn" || b.t !== "fn" || a.params.length !== b.params.length) return;
      a.params.forEach((x, i) => walk(x, b.params[i]));
      walk(a.ret, b.ret);
      const ra = s.resolveRow(a.eff), rb = s.resolveRow(b.eff);
      if (ra.tail !== null && !ra.effs.includes(e) && (rb.effs.includes(e) || (rb.tail !== null && σ.has(rb.tail)))) out.add(ra.tail);
    };
    walk(sc.type, at);
    // Only a variable a function it is given or gives has in its row: the
    // row of the definition alone is where it is called (pure `append`
    // called inside a handled function has that function's row), and a
    // body that performs the effect names it there.
    const own = new Set<number>();
    const rows = (t: Type, outer: boolean) => {
      t = s.resolve(t);
      if (t.t === "con") t.args.forEach((x) => rows(x, false));
      if (t.t !== "fn") return;
      const r = s.resolveRow(t.eff);
      if (!outer && r.tail !== null) own.add(r.tail);
      t.params.forEach((x) => rows(x, false));
      rows(t.ret, false);
    };
    rows(sc.type, true);
    return new Set([...out].filter((v) => own.has(v)));
  }
  // A node's type, from the library's check where the node is the
  // library's (map, sum).
  const typeOf = (id: Id): Type | undefined => { for (let i: Info | undefined = info; i; i = i.layer) { const t = i.typeOf.get(id); if (t) return t; } return undefined; };
  const typeAt = (id: Id, orig: Map<Id, Id>) => typeOf(orig.get(id) ?? id);
  const isOp = (id: Id) => { const n = nodes[id]; return n?.kind === "ref" && ops.includes(n.target) ? ops.indexOf(n.target) : -1; };

  // Does the definition's body need anything done, under σ? Also where
  // only a definition it uses handles the effect: the call goes to that
  // one's rewritten copy.
  const handling = new Set([...reached].filter((d) => subtree(code, (code.nodes[d] as NodeOf<"def">).body!).some((x) => {
    const n = code.nodes[x];
    return (n.kind === "match" && handles(n)) || (n.kind === "ref" && ops.includes(n.target));
  })));
  function touched(d: Id, σ: Set<number>): boolean {
    const t = info.schemes.get(d)?.type;
    if (t && mentions(t, σ)) return true;
    if (handling.has(d) || [...dependenciesOfAll(code, [d])].some((x) => handling.has(x))) return true;
    return subtree(code, (code.nodes[d] as NodeOf<"def">).body!).some((x) => {
      const t0 = typeOf(x);
      return !!t0 && mentions(t0, σ);
    });
  }

  // The definitions as used: by d and σ.
  // σ, of the scheme's variables, as those of the types its body was
  // checked with (a library definition's are numbered apart).
  function inBody(d: Id, σ: Set<number>): Set<number> {
    const sc = info.schemes.get(d)?.type, bt = typeOf((code.nodes[d] as NodeOf<"def">).body!);
    if (!σ.size || !sc || !bt) return σ;
    const out = new Set<number>();
    const walk = (a: Type, b: Type) => {
      a = s.resolve(a); b = s.resolve(b);
      if (a.t === "con" && b.t === "con" && a.args.length === b.args.length) a.args.forEach((x, i) => walk(x, b.args[i]));
      if (a.t !== "fn" || b.t !== "fn" || a.params.length !== b.params.length) return;
      a.params.forEach((x, i) => walk(x, b.params[i]));
      walk(a.ret, b.ret);
      const ra = s.resolveRow(a.eff), rb = s.resolveRow(b.eff);
      if (ra.tail !== null && σ.has(ra.tail) && rb.tail !== null) out.add(rb.tail);
    };
    walk(sc, bt);
    return out;
  }
  const versions = new Map<string, Id>();
  const rootSet = new Set(roots);
  const todo: (() => void)[] = [];
  function version(d: Id, σ: Set<number>): Id {
    const key = `${d}|${[...σ].sort((a, b) => a - b).join(",")}`;
    if (versions.has(key)) return versions.get(key)!;
    const t = info.schemes.get(d)?.type;
    const takes = carries(t, σ);
    σ = inBody(d, σ);
    if (!reached.has(d) || !touched(d, σ)) { versions.set(key, d); return d; }
    const def = code.nodes[d] as NodeOf<"def">;
    const lam = code.nodes[def.body!];
    if (takes && lam.kind !== "lambda") throw new Left(`${names[d] ?? d} is a value that performs it`);
    // A copy, so what isn't reached any more still checks as it was; a
    // root in place, when its inputs stay.
    if (!σ.size && !takes && rootSet.has(d)) {
      versions.set(key, d);
      todo.push(() => rewrite(def.body!, σ, null, new Map(), true));
      return d;
    }
    readBody(d);
    const c = freshId();
    versions.set(key, c);
    defs.push(c);
    newNames[c] = `${names[d] ?? d} given ${effName}`;
    todo.push(() => {
      const orig = new Map<Id, Id>();
      const body = copy(def.body!, orig);
      nodes[c] = { id: c, kind: "def", body } as Node;
      rewrite(body, σ, null, orig, true);
    });
    return c;
  }
  // A root performing the effect outside every handler: its cases there
  // perform it, to the world.
  function worldCases(d: Id, lam: NodeOf<"lambda">, σ: Set<number>, orig: Map<Id, Id>) {
    const r = info.schemes.get(d)?.type;
    const rz = r && s.resolve(r);
    const performs = rz?.t === "fn" && s.resolveRow(rz.eff).effs.includes(e);
    if (!performs) { rewrite(lam.body, σ, null, orig); return; }
    nodes[lam.id] = { ...lam, body: worldLet((mine) => { rewrite(lam.body, σ, mine, orig); return lam.body; }) };
  }

  // A copy with fresh ids, `orig` mapping them to the ones checked.
  // Copied from the program as checked: a definition rewritten in place
  // may be copied too.
  function copy(root: Id, orig: Map<Id, Id>): Id {
    const inside = subtree(code, root);
    const fresh = new Map<Id, Id>();
    for (const id of inside) { const f = freshId(); fresh.set(id, f); orig.set(f, id); if (names[id]) newNames[f] = names[id]; }
    for (const id of inside) { const m = mapIds(code.nodes[id], (x) => fresh.get(x) ?? x); nodes[m.id] = m; }
    return fresh.get(root)!;
  }
  // The cases given to the code: through a definition, not a lambda
  // called where it is written, which the checker reads as a let and
  // generalizes (a case answering 12 for a Float64 would be an Int).
  const helpers = new Map<number, Id>();
  const given = (body: Id, cases: Id[]): Id => {
    if (!helpers.has(cases.length)) {
      const d = freshId(), f = binder("code"), xs = cases.map(() => binder("case"));
      nodes[d] = { id: d, kind: "def", body: lambda([f, ...xs], call(ref(f), xs.map(ref))) } as Node;
      defs.push(d);
      newNames[d] = `given ${effName} cases`;
      helpers.set(cases.length, d);
    }
    return call(ref(helpers.get(cases.length)!), [body, ...cases]);
  };
  const binder = (name: string): Id => { const id = freshId(); nodes[id] = { id, kind: "binder" }; newNames[id] = name; return id; };
  const ref = (target: Id): Id => { const id = freshId(); nodes[id] = { id, kind: "ref", target }; return id; };
  const call = (fn: Id, args: Id[]): Id => { const id = freshId(); nodes[id] = { id, kind: "call", fn, args }; return id; };
  const lambda = (params: Id[], body: Id): Id => { const id = freshId(); nodes[id] = { id, kind: "lambda", params, body }; return id; };

  // The code under id, ev the cases it is given (null: none here).
  // `top`: a definition's own lambda, which takes the cases if its type
  // says it may perform the effect.
  function rewrite(id: Id, σ: Set<number>, ev: Id[] | null, orig: Map<Id, Id>, top = false): void {
    const n = nodes[id];
    if (!n) return;
    if (n.kind === "match" && n.arms.some((a) => info.owner.get((nodes[a] as NodeOf<"arm">).variant) === e)) {
      const arms = ops.map((op) => n.arms.map((a) => nodes[a] as NodeOf<"arm">).find((a) => a.variant === op)!);
      const cases = arms.map((a) => { rewrite(a.body, σ, ev, orig); return lambda(a.binds, a.body); });
      const mine = ops.map((op) => binder(`${names[op] ?? "operation"} case`));
      rewrite(n.scrutinee, σ, mine, orig);
      let inner = n.scrutinee;
      if (n.otherwise) {
        const fin = nodes[n.otherwise];
        if (fin.kind !== "lambda") throw new Left("a finish that isn't a function written there");
        rewrite(fin.body, σ, ev, orig);
        inner = call(n.otherwise, [inner]);
      }
      // `game()` handled: game itself is the code given the cases.
      const ic = nodes[inner], fr = ic?.kind === "call" ? nodes[ic.fn] : undefined;
      const bare = ic?.kind === "call" && ic.args?.length === mine.length && ic.args.every((a, i) => { const r = nodes[a]; return r.kind === "ref" && r.target === mine[i]; }) && fr?.kind === "ref" && !mine.includes(fr.target);
      nodes[id] = { ...(nodes[given(bare ? ic.fn : lambda(mine, inner), cases)] as Node), id };
      return;
    }
    if (n.kind === "lambda") {
      const t = typeAt(id, orig);
      if ((top || !letLambda.has(id)) && carries(t, σ)) {
        if (n.results) throw new Left("a function with results that performs it");
        const mine = ops.map((op) => binder(`${names[op] ?? "operation"} case`));
        nodes[id] = { ...n, params: [...n.params, ...mine] };
        rewrite(n.body, σ, mine, orig);
      } else rewrite(n.body, σ, ev, orig);
      return;
    }
    if (n.kind === "ref") {
      const t = nodes[n.target];
      if (ops.includes(n.target)) throw new Left("an operation given as a value");
      if (t?.kind !== "def" && t?.kind !== "builtin" && t?.kind !== "variant" && t?.kind !== "field") return;
      const at = typeAt(id, orig);
      const { target, takes } = callee(n.target, at, σ);
      // A function given as a value where it is called with the cases,
      // that doesn't take them: one that does, calling it.
      if (carries(at, σ) && !takes) {
        const z = s.resolve(at!) as Extract<Type, { t: "fn" }>;
        const xs = z.params.map(() => binder("input")), mine = ops.map((op) => binder(`${names[op] ?? "operation"} case`));
        nodes[id] = { ...(nodes[lambda([...xs, ...mine], call(ref(target), xs.map(ref)))] as Node), id };
        return;
      }
      if (target !== n.target) nodes[id] = { ...n, target };
      return;
    }
    if (isCall(n) && n.args) {
      const i = isOp(n.fn);
      if (i >= 0) {
        if (!ev) throw new Left("an operation performed where no cases are given");
        nodes[n.fn] = { id: n.fn, kind: "ref", target: ev[i] };
        for (const a of n.args) rewrite(a, σ, ev, orig);
        return;
      }
      const f = nodes[n.fn];
      const t = typeAt(n.fn, orig);
      let passes = false;
      if (f.kind === "lambda") { letLambda.add(n.fn); rewrite(f.body, σ, ev, orig); }
      else if (f.kind === "ref" && ["def", "builtin", "variant", "field"].includes(nodes[f.target]?.kind ?? "")) {
        const c = callee(f.target, t, σ);
        passes = c.takes;
        if (c.target !== f.target) nodes[n.fn] = { ...f, target: c.target };
      } else {
        passes = carries(t, σ);
        rewrite(n.fn, σ, ev, orig);
      }
      // A function given where the callee's own type closes its row with
      // the effect (a button's click, `(Event) -[Handler]-> Unit`) is kept
      // for the world to call: it performs to the world. One a builtin
      // calls while it runs can't be given the cases.
      const target = f.kind === "ref" ? nodes[f.target] : undefined;
      const declared = target?.kind === "builtin" ? SIGS[target.id]?.(new Subst()) : target?.kind === "def" ? info.schemes.get(target.id)?.type : target?.kind === "variant" ? t : undefined;
      n.args.forEach((a, i) => {
        const p = declared?.t === "fn" ? declared.params[i] : undefined;
        const pz = p && (target?.kind === "builtin" ? p : s.resolve(p));
        const closed = pz?.t === "fn" && (target?.kind === "builtin" ? pz.eff : s.resolveRow(pz.eff)).tail === null && (target?.kind === "builtin" ? pz.eff : s.resolveRow(pz.eff)).effs.includes(e);
        if (closed) { worldArg(a, σ, orig); return; }
        // One the builtin calls holds the cases where the
        // builtin is called; one it keeps as data (a list's item) takes
        // them as any value does.
        if (target?.kind === "builtin" && pz?.t === "fn" && carries(typeAt(a, orig), σ)) {
          if (!ev) throw new Left(`a builtin calling a function that performs it where no cases are given (${target.id})`);
          // A search's paths (all's thunk): the cases a path holds may act
          // on what the search is inside (I821's put state), so not yet.
          if (pz.eff.effs.includes(CHOICE)) throw new Left(`a search calling a function that performs it (${target.id})`);
          closedOver(a, σ, ev, orig);
          return;
        }
        rewrite(a, σ, ev, orig);
      });
      if (passes) {
        if (!ev) throw new Left("a call that performs it where no cases are given");
        nodes[id] = { ...(nodes[id] as NodeOf<"call">), args: [...n.args, ...ev.map(ref)] } as Node;
      }
      return;
    }
    if (n.kind === "call" && carries(typeAt(n.fn, orig), σ)) throw new Left("a relation used that performs it");
    for (const c of children(n)) rewrite(c, σ, ev, orig);
  }
  const letLambda = new Set<Id>();
  // Cases that perform the operations, to the world; `body` given them.
  function worldLet(body: (mine: Id[]) => Id): Id {
    const mine = ops.map((op) => binder(`${names[op] ?? "operation"} case`));
    const cases = ops.map((op) => {
      const fields = (code.nodes[op] as NodeOf<"variant">).fields.map(() => binder("input"));
      return lambda(fields, call(ref(op), fields.map(ref)));
    });
    return given(lambda(mine, body(mine)), cases);
  }
  // A function the world calls: its cases the world's.
  function worldArg(a: Id, σ: Set<number>, orig: Map<Id, Id>): void {
    const n = nodes[a];
    if (n.kind === "lambda") {
      letLambda.add(a);
      nodes[a] = { ...n, body: worldLet((mine) => { rewrite(n.body, σ, mine, orig); return n.body; }) };
      return;
    }
    rewrite(a, σ, null, orig);
    // A value made elsewhere is closed already; a definition that takes
    // the cases is given the world's.
    const m = nodes[a];
    if (m.kind !== "ref" || nodes[m.target]?.kind !== "def" || !carries(info.schemes.get(m.target)?.type, new Set())) return;
    const z = s.resolve(typeAt(a, orig)!) as Extract<Type, { t: "fn" }>;
    const moved = freshId();
    nodes[moved] = { ...nodes[a], id: moved } as Node;
    const xs = z.params.map(() => binder("input"));
    nodes[a] = { ...(nodes[lambda(xs, worldLet((mine) => call(moved, [...xs.map(ref), ...mine.map(ref)])))] as Node), id: a };
  }
  // A function a builtin calls while it runs: it can't be
  // given the cases, so it holds those where the builtin is called, the
  // nearest handler's there as at each of its calls.
  function closedOver(a: Id, σ: Set<number>, ev: Id[], orig: Map<Id, Id>): void {
    const n = nodes[a];
    if (n.kind === "lambda") { letLambda.add(a); rewrite(n.body, σ, ev, orig); return; }
    rewrite(a, σ, ev, orig);
    const z = s.resolve(typeAt(a, orig)!) as Extract<Type, { t: "fn" }>;
    const moved = freshId();
    nodes[moved] = { ...nodes[a], id: moved } as Node;
    const xs = z.params.map(() => binder("input"));
    nodes[a] = { ...(nodes[lambda(xs, call(moved, [...xs.map(ref), ...ev.map(ref)]))] as Node), id: a };
  }
  // A definition, builtin or case used at type `at`: what is used, and
  // whether it takes the cases.
  function callee(target: Id, at: Type | undefined, σ: Set<number>): { target: Id; takes: boolean } {
    if (nodes[target]?.kind !== "def" || !reached.has(target)) return { target, takes: false };
    const σ2 = instance(target, at, σ);
    return { target: version(target, σ2), takes: carries(info.schemes.get(target)?.type, σ2) };
  }

  // A root keeps its inputs: one that performs the effect outside every
  // handler makes cases that perform it to the world.
  for (const r of roots) {
    const d = code.nodes[r];
    if (d?.kind !== "def" || !d.body || !reached.has(r)) continue;
    const lam = code.nodes[d.body];
    if (lam.kind === "lambda" && carries(info.schemes.get(r)?.type, new Set())) todo.push(() => worldCases(r, lam, new Set(), new Map()));
    else version(r, new Set());
  }
  let done = 0;
  while (todo.length) { todo.shift()!(); done++; }
  if (debug()) console.error(`evidence: ${effName}: ${done} rewritten, versions ${[...versions].filter(([k, v]) => !k.startsWith(v)).map(([k]) => names[k.split("|")[0]] + "|" + k.split("|")[1]).join(", ")}`);
  return { code: { nodes, defs }, names: newNames };
}


// A rough text of the code, for TERS_EVIDENCE_DEBUG; `at` marked.
function shown(code: Code, names: Names, id: Id, at: Id, depth = 0): string {
  const n = code.nodes[id], nm = (x: Id) => names[x] ?? x.slice(0, 5);
  if (!n || depth > 60) return "…";
  const r = (x: Id) => shown(code, names, x, at, depth + 1);
  const t = n.kind === "ref" ? nm(n.target) : n.kind === "lit" ? JSON.stringify(n.value) : n.kind === "call" && n.args ? `${r(n.fn)}(${n.args.map(r).join(", ")})` : n.kind === "lambda" ? `(${n.params.map(nm).join(", ")}) => ${r(n.body)}` : n.kind === "match" ? `match ${r(n.scrutinee)} {${n.arms.map((a) => { const m = code.nodes[a] as NodeOf<"arm">; return ` ${nm(m.variant)}(${m.binds.map(nm).join(",")}) -> ${r(m.body)}`; }).join(";")} }` : `<${n.kind}>`;
  return id === at ? `⟦${t}⟧` : t;
}
