// Pure branches of `together` (BACKLOG L62, LANGUAGE-NEEDS-2026-10-24.md
// "Parallelism"): a `together` whose actions do nothing to the world, no
// Update, no waiting, no Choice, no draw from the shared random stream and
// none of the program's own effects (whose handler is shared state) may
// run its branches on other cores, and nobody can tell: the answer is the
// same either way. Its actions are one list, so they share one row; the
// row says it, with no word in the program. Haskell's `par` (Marlow et
// al., "Seq no more", 2010) without the annotation: `together` already
// says "independent", and the row says "and safe".
//
// The runtime decides by cost whether to (a branch worth less than a
// thread hop runs in place, C41); this only marks the calls it may.

import { originalOf, SPLIT_COPIED_FROM } from "./prelude-ids.ts";
import { dependenciesOfAll, nodesOfKind, subtree, type Code, type Id, type NodeOf, isCall } from "../model.ts";
import { preludeDef } from "./arith.ts";
import type { Info } from "./infer.ts";
import { ABORT, S, SIGS, writtenItems } from "./std.ts";
import { CHOICE, DIVERGE, Subst, type Type } from "./types.ts";

// What a branch may do and still run elsewhere: stop (Abort), or run long
// (Diverge). Everything else is shared with the caller or the world.
const ALONE: ReadonlySet<Id> = new Set([ABORT, DIVERGE]);

// What an action itself does: the effects named by what its body calls
// (a builtin's signature, a definition's generalized type, an operation's
// effect). Its type can't say: unified with together's, every action's row
// is the whole list's, Await and all. Null when it calls a function it was
// given or one computed, whose effects only the caller knows, unless
// `given` says what every function given for that input does (C266).
export type Given = (binder: Id) => Set<Id> | null;
export function ownEffects(code: Code, info: Info, body: Id, given?: Given): Set<Id> | null {
  const out = new Set<Id>();
  const binders = new Set<Id>();
  for (const id of subtree(code, body)) { const n = code.nodes[id]; if (n?.kind === "lambda") n.params.forEach((p) => binders.add(p)); }
  // What a search written in place in first, all or count chooses is
  // theirs to answer (first(lookup(m, k), n), C293): no Choice of the
  // action's.
  const searched = new Set<Id>();
  for (const id of subtree(code, body)) {
    const n = code.nodes[id];
    if (!isCall(n) || !n.args.length) continue;
    const f = code.nodes[n.fn], s = code.nodes[n.args[0]];
    if (f?.kind === "ref" && (f.target === S.first || f.target === S.all || f.target === S.count) && s?.kind === "lambda" && !s.params.length) subtree(code, s.id).forEach((x) => searched.add(x));
  }
  let at: Id = body;
  const effsOf = (t: Type | undefined) => { if (t?.t === "fn") t.eff.effs.forEach((e) => { if (e !== CHOICE || !searched.has(at)) out.add(e); }); };
  // The refs called, each a given function's call where `given` knows it.
  const called = new Set<Id>();
  for (const id of subtree(code, body)) {
    const n = code.nodes[id];
    if (isCall(n)) {
      const f = code.nodes[n.fn];
      // A let (a lambda written in place, called at once): what it does
      // is its body's, in the subtree too.
      if (f?.kind === "lambda") continue;
      if (f?.kind !== "ref") return null;
      const target = code.nodes[f.target];
      if (target?.kind === "binder" && !binders.has(target.id) && given) {
        const g = given(target.id);
        if (!g) return null;
        g.forEach((e) => out.add(e));
        called.add(f.id);
        continue;
      }
      if (!target || target.kind === "binder" || target.kind === "lambda") return null;
    }
    if (n?.kind !== "ref" || called.has(n.id)) continue;
    at = n.id;
    const target = code.nodes[n.target];
    if (!target) continue;
    // A function from outside the action, given to something it calls
    // (map(xs, g) with g the caller's): only the caller knows what g does.
    if (target.kind === "binder" && !binders.has(target.id)) {
      const t = info.typeOf.get(n.id);
      if ((t && info.subst ? info.subst.zonk(t) : t)?.t === "fn") return null;
      continue;
    }
    if (target.kind === "variant") {
      const owner = info.owner.get(target.id), td = owner ? code.nodes[(code.nodes[owner] as NodeOf<"def">).body!] : undefined;
      if (td?.kind === "typedef" && td.effect) out.add(owner!);
    } else if (target.kind === "def") {
      const scheme = info.schemes.get(target.id);
      effsOf(scheme ? (info.subst ? info.subst.zonk(scheme.type) : scheme.type) : undefined);
    } else if (SIGS[n.target]) effsOf(SIGS[n.target](new Subst()));
  }
  return out;
}

// The calls of `together` whose actions, written in place as a list of
// lambdas, may run on other cores.
export function pureTogethers(code: Code, info: Info): Set<Id> {
  return new Set(pureActions(code, info).keys());
}

// Those a target may run at once with nothing to tell (C41): run in order,
// an action that aborts stops the ones after it, so none after one that
// may abort may run long (Diverge), where at once it would keep the
// together waiting. Then every action's answer, or the first abort in
// order, is the together's either way.
export function parallelTogethers(code: Code, info: Info): Set<Id> {
  const out = new Set<Id>();
  for (const [call, effs] of pureActions(code, info)) {
    const firstAbort = effs.findIndex((e) => e.has(ABORT));
    if (firstAbort < 0 || !effs.slice(firstAbort + 1).some((e) => e.has(DIVERGE))) out.add(call);
  }
  return out;
}

// The calls of `map` and `keep` a target may share out by items (C42,
// C43): the function written in place, doing nothing but compute, as a
// together's action may. Run in order, an item that aborts stops the ones
// after it, so a function that may abort may not also run long.
// all pass, any pass and first where (C43) stop at the first item that decides, so a
// test that may run long may not be run on an item past it: their tests
// may abort, never run long.
export type ListJob = "map" | "keep" | "all" | "any" | "first";
// `given` (C266, on C's threads): a function given by the caller (the
// pool's `updated in pool(pool, f)`, its map calling f) is known by what
// every caller gives for it.
export function parallelLists(code: Code, info: Info, callers = false): Map<Id, ListJob> {
  const given = callers ? givenEffects(code, info) : undefined;
  // Not where the item reaches an effect some operation of which a handler
  // may answer later (its case given the rest): the rest can outlive the
  // item and be run by the caller, and on C a handler's fiber is the
  // thread's (crew's `start crew`, each worker made into steps of Work on
  // the pool's threads and stepped by the main one, crashed).
  const later = (d: Id) => { const td = code.nodes[(code.nodes[d] as NodeOf<"def"> | undefined)?.body ?? ""]; return td?.kind === "typedef" && !!td.effect && td.variants.some((v) => (code.nodes[v] as NodeOf<"variant"> | undefined)?.later); };
  const handlesLater = (lambda: Id) => [...dependenciesOfAll(code, [lambda])].some(later);
  // List's map, and the array's that a split puts in its place (C196).
  const kinds = new Map<Id | undefined, ListJob>([[preludeDef("map"), "map"], [preludeDef("array map"), "map"], [preludeDef("array map in order"), "map"], [preludeDef("keep"), "keep"], [preludeDef("all pass"), "all"], [preludeDef("any pass"), "any"], [preludeDef("first where"), "first"]]), out = new Map<Id, ListJob>();
  for (const n of nodesOfKind(code, "call")) {
    if (!isCall(n) || n.args.length !== 2) continue;
    const f = code.nodes[n.fn], l = code.nodes[n.args[1]];
    // Or the copy the arrays pass made of one (C93), or a split (C196) of
    // one that gives no list.
    const target = f?.kind === "ref" ? (f as NodeOf<"ref">).target : undefined;
    const split = target && kinds.get(originalOf(SPLIT_COPIED_FROM.get(target) ?? target));
    const kind = target ? kinds.get(originalOf(target)) ?? (split === "all" || split === "any" || split === "first" ? split : undefined) : undefined;
    if (!kind || l?.kind !== "lambda" || l.params.length !== 1) continue;
    const own = ownEffects(code, info, l.body, given);
    const stops = kind === "all" || kind === "any" || kind === "first";
    if (handlesLater(l.id)) continue;
    if (own && [...own].every((e) => ALONE.has(e)) && !(own.has(DIVERGE) && (stops || own.has(ABORT)))) out.set(n.id, kind);
  }
  return out;
}
// What the functions given for a definition's input do (C266): the input
// of a definition (its body a lambda) only ever called directly, and at
// each call a lambda written there, a definition, or an input of the
// caller's known the same way. Null where any isn't.
export function givenEffects(code: Code, info: Info): Given {
  const inputOf = new Map<Id, { def: Id; j: number }>();
  for (const d of nodesOfKind(code, "def")) {
    const b = d.body != null ? code.nodes[d.body] : undefined;
    if (b?.kind === "lambda") (b as NodeOf<"lambda">).params.forEach((p: Id, j: number) => inputOf.set(p, { def: d.id, j }));
  }
  // Each definition's calls, and whether it is ever used other than called.
  const calls = new Map<Id, { args: Id[] }[]>(), loose = new Set<Id>(), fns = new Set<Id>();
  for (const n of nodesOfKind(code, "call")) if (isCall(n)) { const f = code.nodes[n.fn]; if (f?.kind === "ref") { fns.add(f.id); const c = calls.get(f.target) ?? []; c.push(n); calls.set(f.target, c); } }
  for (const n of nodesOfKind(code, "ref")) if (n.kind === "ref" && inputOf.size && !fns.has(n.id) && code.nodes[n.target]?.kind === "def") loose.add(n.target);
  const memo = new Map<Id, Set<Id> | null>(), going = new Set<Id>();
  const given: Given = (binder) => {
    if (memo.has(binder)) return memo.get(binder)!;
    const at = inputOf.get(binder);
    if (!at || loose.has(at.def) || going.has(binder)) return null;
    going.add(binder);
    let out: Set<Id> | null = new Set<Id>();
    for (const c of calls.get(at.def) ?? []) {
      const a = code.nodes[c.args[at.j]];
      let e: Set<Id> | null = null;
      if (a?.kind === "lambda") e = ownEffects(code, info, a.body, given);
      else if (a?.kind === "ref" && code.nodes[a.target]?.kind === "def" && !SIGS[a.target]) {
        const scheme = info.schemes.get(a.target), t = scheme ? (info.subst ? info.subst.zonk(scheme.type) : scheme.type) : undefined;
        e = t?.t === "fn" ? new Set(t.eff.effs) : null;
      } else if (a?.kind === "ref" && a.target === binder) e = new Set();
      // (The input passed on as it was, by the definition calling itself:
      // what its other callers give.)
      else if (a?.kind === "ref" && code.nodes[a.target]?.kind === "binder") e = given(a.target);
      if (!e) { out = null; break; }
      e.forEach((x) => out!.add(x));
    }
    going.delete(binder);
    memo.set(binder, out);
    return out;
  };
  return given;
}
export const parallelMaps = (code: Code, info: Info): Set<Id> => new Set([...parallelLists(code, info)].filter(([, k]) => k === "map").map(([id]) => id));

// The folds of a list a target may share out by items when they add an
// Int for each (C42): every arm doing nothing but compute, as a map's
// function may. A fold works out the rest's result before an item's arm,
// so in turn the last item's arm runs first: the runtime shares the items
// from the last, and an abort is the one the fold in turn would meet first.
export function parallelFolds(code: Code, info: Info): Set<Id> {
  const out = new Set<Id>();
  for (const n of nodesOfKind(code, "fold")) if (parallelFold(code, info, n)) out.add(n.id);
  return out;
}
// One fold, so: what asks of a few folds needn't type every body of the
// library's with one (its types are worked out as asked, infer.ts
// libraryLater).
export function parallelFold(code: Code, info: Info, n: NodeOf<"fold">): boolean {
  const effs = n.arms.map((a) => ownEffects(code, info, (code.nodes[a] as NodeOf<"arm">).body));
  const all = new Set(effs.flatMap((e) => (e ? [...e] : [CHOICE])));
  return effs.every((e) => e) && [...all].every((e) => ALONE.has(e)) && !(all.has(DIVERGE) && all.has(ABORT));
}

// The calls of `count` and `all` a target may share out by the
// alternatives of their search's first choice (C43): the search written in
// place, doing nothing but compute and choose, as a map's function may.
// first stops at the first item with an answer, so as all pass's test its
// search may abort, never run long.
export function parallelCounts(code: Code, info: Info): Map<Id, "count" | "all" | "first"> {
  const out = new Map<Id, "count" | "all" | "first">();
  for (const n of nodesOfKind(code, "call")) {
    if (!isCall(n) || !n.args.length) continue;
    const f = code.nodes[n.fn], l = code.nodes[n.args[0]];
    const target = f?.kind === "ref" ? (f as NodeOf<"ref">).target : undefined;
    const kind = target === S.count ? "count" : target === S.all ? "all" : target === S.first ? "first" : undefined;
    if (!kind || n.args.length !== (kind === "first" ? 2 : 1) || l?.kind !== "lambda" || l.params.length) continue;
    const own = ownEffects(code, info, l.body);
    if (own && [...own].every((e) => e === CHOICE || ALONE.has(e)) && !(own.has(DIVERGE) && (kind === "first" || own.has(ABORT))) && !budgets(code, l.body) && !handles(code, info, l.body)) out.set(n.id, kind);
  }
  return out;
}

// Whether a search sets a budget (`with fuel`), itself or in what it
// calls: one around its choices is spent by every alternative in turn, so
// a run of one alternative alone would start it afresh (C43).
function budgets(code: Code, body: Id): boolean {
  const seen = new Set<Id>(), todo = [body];
  while (todo.length) {
    for (const id of subtree(code, todo.pop()!)) {
      const n = code.nodes[id];
      if (n?.kind !== "ref") continue;
      if (n.target === S.fuel) return true;
      const d = code.nodes[n.target];
      if (d?.kind === "def" && d.body && !seen.has(d.id)) { seen.add(d.id); todo.push(d.body); }
    }
  }
  return false;
}

// Whether a search handles an operation (Abort's, or its own), itself or
// in what it calls: a handler around a choice ends the search's
// alternatives there with its answer (an abort under Choice cuts the rest),
// which a piece run alone can't know of (I219).
function handles(code: Code, info: Info, body: Id): boolean {
  const seen = new Set<Id>(), todo = [body];
  while (todo.length) {
    for (const id of subtree(code, todo.pop()!)) {
      const n = code.nodes[id];
      if (n?.kind === "arm") {
        const owner = info.owner.get(n.variant), td = owner ? code.nodes[(code.nodes[owner] as NodeOf<"def">).body!] : undefined;
        if (td?.kind === "typedef" && td.effect) return true;
      }
      if (n?.kind !== "ref") continue;
      const d = code.nodes[n.target];
      if (d?.kind === "def" && d.body && !seen.has(d.id)) { seen.add(d.id); todo.push(d.body); }
    }
  }
  return false;
}

// Each marked call, with each action's own effects.
function pureActions(code: Code, info: Info): Map<Id, Set<Id>[]> {
  const together = preludeDef("together");
  const out = new Map<Id, Set<Id>[]>();
  if (!together) return out;
  for (const n of nodesOfKind(code, "call")) {
    if (!isCall(n) || n.args.length !== 1) continue;
    const f = code.nodes[n.fn];
    if (f?.kind !== "ref" || (f as NodeOf<"ref">).target !== together) continue;
    // The actions written in place, each a lambda of nothing.
    const list: Id[] = writtenItems(code.nodes, n.args[0]) ?? [""];
    const effs = list.map((a) => {
      const l = code.nodes[a];
      const own = l?.kind === "lambda" && !l.params.length ? ownEffects(code, info, l.body) : null;
      return own !== null && [...own].every((e) => ALONE.has(e)) ? own : null;
    });
    if (list.length > 0 && effs.every((e) => e)) out.set(n.id, effs as Set<Id>[]);
  }
  return out;
}

// Divide and conquer (C61 e): a call in a definition's body given two
// calls of that definition itself, g(f(a), f(b)), may run the two on
// other cores when f only computes, as a together's actions may. Their
// inputs, and the call's others, are worked out first: so those must do
// nothing at all (not even stop), or the first stop in order could change.
// The call, and the positions of the two calls of f among its inputs.
export function parallelHalves(code: Code, info: Info): Map<Id, [number, number]> {
  const out = new Map<Id, [number, number]>();
  for (const d of nodesOfKind(code, "def")) {
    if (d.kind !== "def" || !d.body) continue;
    const lam = code.nodes[d.body];
    if (lam?.kind !== "lambda") continue;
    const own = ownEffects(code, info, lam.body);
    if (!own || ![...own].every((e) => ALONE.has(e)) || (own.has(DIVERGE) && own.has(ABORT))) continue;
    const self = (id: Id) => { const c = code.nodes[id]; return isCall(c) && code.nodes[c.fn]?.kind === "ref" && (code.nodes[c.fn] as NodeOf<"ref">).target === d.id; };
    const refsSelf = (id: Id) => subtree(code, id).some((x) => { const r = code.nodes[x]; return r?.kind === "ref" && r.target === d.id; });
    const none = (id: Id) => { const e = ownEffects(code, info, id); return !!e && e.size === 0; };
    // Not inside a lambda of its own (that runs when it's called), but a
    // let's (a lambda called at once) is the body's.
    const lets = new Set<Id>();
    const inner = new Set<Id>();
    for (const id of subtree(code, lam.body)) {
      const n = code.nodes[id];
      if (isCall(n) && code.nodes[n.fn]?.kind === "lambda") lets.add(n.fn);
      if (n?.kind === "lambda" && !lets.has(id)) for (const x of subtree(code, id)) if (x !== id) inner.add(x);
    }
    for (const id of subtree(code, lam.body)) {
      const n = code.nodes[id];
      if (!isCall(n) || inner.has(id) || code.nodes[n.fn]?.kind !== "ref") continue;
      const at = n.args.flatMap((a, j) => (self(a) ? [j] : []));
      if (at.length !== 2) continue;
      const calls = at.map((j) => code.nodes[n.args[j]] as NodeOf<"call">);
      if (calls.some((c) => (c.args ?? []).some((a) => refsSelf(a) || !none(a)))) continue;
      if (n.args.some((a, j) => !at.includes(j) && (refsSelf(a) || !none(a))) || !none(n.fn)) continue;
      out.set(id, [at[0], at[1]]);
    }
  }
  return out;
}

// A fold over a tree (C61 e): an arm given two folded results whose body
// does nothing but compute, and needs both (each read outside any branch
// of an if or a match, so working out both first does no more than the
// fold in turn). Nothing in its arms may stop either, since the two are
// worked out before the arm, in an order the arm's body may not keep.
// Each such fold, with those arms.
export function parallelTreeFolds(code: Code, info: Info): Map<Id, Set<Id>> {
  const out = new Map<Id, Set<Id>>();
  for (const n of nodesOfKind(code, "fold")) {
    if (n.kind !== "fold") continue;
    const arms = n.arms.map((a) => code.nodes[a] as NodeOf<"arm">);
    const effs = arms.map((a) => ownEffects(code, info, a.body));
    if (!effs.every((e) => e && e.size === 0)) continue;
    const two = new Set(arms.filter((a) => a.results.filter((r) => r).length === 2 && a.results.every((r) => !r || surely(code, a.body, r))).map((a) => a.id));
    if (two.size) out.set(n.id, two);
  }
  return out;
}
// Whether x is read in e outside any branch: not in a match's or a fold's
// arms, nor in a lambda (a let's, called at once, is e's own).
function surely(code: Code, e: Id, x: Id): boolean {
  const n = code.nodes[e];
  if (!n) return false;
  if (n.kind === "ref") return n.target === x;
  if (n.kind === "match" || n.kind === "fold") return surely(code, n.scrutinee, x);
  if (n.kind === "lambda") return false;
  if (isCall(n)) {
    const f = code.nodes[n.fn];
    if (f?.kind === "lambda") return (n.args ?? []).some((a) => surely(code, a, x)) || surely(code, f.body, x);
    return surely(code, n.fn, x) || (n.args ?? []).some((a) => surely(code, a, x));
  }
  return false;
}
