// Work that doesn't change from one call of a lambda to the next, done once
// (C81, GAPS.md round 7 S2). sheet's `grid` is
// `map(rows, (r) => grid row(r, columns used(sheet), width of(results)))`:
// `columns used(sheet)` walks every cell, and it was walked again for every
// row. A call of a definition inside a lambda given to a call (`map`,
// `keep`, `for each`, any definition), whose inputs are all bound outside
// that lambda and which can do nothing but give its value (no effect in
// its type, not even Diverge, so it always ends, and nothing in it that
// stops the program: can-stop.ts), is worked out once, just before the call
// the lambda is given to: `(h ↦ map(rows, (r) ↦ grid row(r, h, …)))(columns
// used(sheet))`. A lambda that is never called then costs the call once; one
// that is called many times saves all but one. Were the call one that stops (an overflow used, `stop with`), a map over no items
// would stop too, as it did (I3021).
//
// Prior art: loop-invariant code motion; in a functional language, GHC's
// full-laziness transformation (Peyton Jones, Partain and Santos, "Let-
// floating", ICFP 1996), which floats such expressions out of lambdas.
//
// A code → code pass, like lift-lets.ts. Calls inside a lambda written
// inside the lambda stay where they are (that one may run any number of
// times, or none). What has no effect needs no handler, so one around it
// doesn't keep it in.

import type { Code, Id, NodeOf } from "../../ters/src/model.ts";
import { fieldWayOf, isUse, isCall, type Call, copyNodes } from "../../ters/src/model.ts";
import { freshId, nodesOfKindIn, parentLookup, subtree } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { OverMap, OverSet, Subst, type Row, type Type } from "../../ters/src/lang/types.ts";
import { HTML_V, SIGS } from "../../ters/src/lang/std.ts";
import { ownFlag } from "./rests.ts";
import { envSet } from "./zero-parts.ts";
import { stops } from "./can-stop.ts";

// `within`: only in these definitions, where the code holds more than the
// program reaches (ters native's: cutting it down first would leave the
// implementations inverses.ts asks about without their nodes, as Larder's).
export function hoistInvariants(code: Code, info: Info, names: Names, within?: ReadonlySet<Id>): { code: Code; info: Info; names: Names; hoisted: number } {
  const nodes = copyNodes(code.nodes);
  const ty = (id: Id): Type => info.subst.zonk(info.typeOf.get(id) ?? { t: "var", v: -1 });
  // An effect's operations are variants as a type's cases are, but
  // performing one isn't building a value: it is done at each call (I2100).
  const operations = new Set(nodesOfKindIn(nodes, "typedef").flatMap((n) => (n.kind === "typedef" && n.effect ? n.variants : [])));
  // Can only give its value: a call of a definition or builtin whose own
  // type has no effect, not even Diverge, and which takes no function (so
  // nothing it is given can bring one in). The type at the call itself
  // isn't asked: its row is the caller's, joined (compile.ts
  // performsNothing reads calls the same way).
  const plainCall = (call: Call, defsOnly: boolean): boolean => {
    const f = nodes[call.fn];
    if (f?.kind !== "ref") return false;
    const target = nodes[f.target];
    if (ownFlag(f.target)) return false;
    if (target?.kind === "variant" || target?.kind === "field") return !defsOnly && !operations.has(f.target);
    let own: Type | undefined;
    if (target?.kind === "builtin" && !defsOnly) own = SIGS[f.target]?.(new Subst());
    else if (target?.kind === "def") {
      if (fieldWayOf(nodes, f.target) || !target.body || nodes[target.body]?.kind !== "lambda" || info.divergent.has(f.target)) return false;
      own = info.schemes.get(f.target)?.type;
    }
    if (own?.t !== "fn" || own.eff.effs.length) return false;
    const t = ty(call.fn);
    return t.t === "fn" && !t.params.some((x) => info.subst.zonk(x).t === "fn");
  };
  const pure = (call: Call) => plainCall(call, true);
  // Nothing inside it may do anything either, nor make a function.
  const quiet = (id: Id): boolean => subtree({ nodes, defs: [] }, id).every((x) => {
    const n = nodes[x];
    if (n.kind === "lambda" || isUse(n) || n.kind === "hole") return false;
    return !isCall(n) || plainCall(n, false);
  });
  // Whether input i of a call is what a page does when something happens to
  // it: the function of `on("click", …)`, or an input a definition only
  // hands to one (`button`'s). It runs once a click, if ever, so moving its
  // work out does it as the page opens and keeps what it gives as long as
  // the page is up: a liquid's Start over held a second tank, whose grains
  // could then never stay on the GPU (I5006). Not a frame's, which runs 60
  // times a second.
  const handing = new Map<string, boolean>();
  const handler = (call: Call, i: number): boolean => {
    const f = nodes[call.fn], target = f?.kind === "ref" ? f.target : undefined;
    if (target === undefined) return false;
    if (target === HTML_V.on) { const event = nodes[call.args[0]]; return i === 1 && !(event?.kind === "lit" && event.value === "frame"); }
    const d = nodes[target], lam = d?.kind === "def" && d.body ? nodes[d.body] : undefined;
    if (lam?.kind !== "lambda" || lam.params[i] === undefined) return false;
    const key = `${target} ${i}`, was = handing.get(key);
    if (was !== undefined) return was;
    handing.set(key, false);
    const body = subtree({ nodes, defs: [] }, lam.body), uses = body.filter((x) => { const n = nodes[x]; return n.kind === "ref" && n.target === lam.params[i]; });
    const handed = new Set(body.flatMap((x) => { const n = nodes[x]; return isCall(n) ? n.args.filter((a, j) => uses.includes(a) && handler(n, j)) : []; }));
    const all = uses.length > 0 && uses.every((u) => handed.has(u));
    handing.set(key, all);
    return all;
  };
  const canStop = stops(code, info);
  let hoisted = 0;
  // Each new node's type, from the nodes it was made of (I203: no check
  // again). A call's facts keyed by its id go with its contents.
  const typeOf = new OverMap(info.typeOf), answered = new OverSet(info.answered ?? new Set<Id>()), spread = new OverSet(info.spread ?? new Set<Id>());
  // Looked up only where a call is hoisted (each node's parent found was
  // most of this pass where none is).
  let parents: ((id: Id) => Id | undefined) | null = null;
  const parent = (id: Id) => (parents ??= parentLookup(code))(id);
  const rowAt = (id: Id): Row => {
    for (let at = parent(id); at !== undefined; at = parent(at)) {
      if (code.nodes[at]?.kind !== "lambda") continue;
      const t = info.typeOf.get(at);
      return t?.t === "fn" ? t.eff : { effs: [], tail: null };
    }
    return { effs: [], tail: null };
  };
  const follow = (from: Id, to: Id) => { if (answered.has(from)) answered.add(to); if (spread.has(from)) spread.add(to); };
  // An embedded or reshaped expression keeps its fact on its node, which a
  // copy would split: such a program is checked again, as before.
  let carried = true;
  // The lambdas given to calls, outermost first.
  const ids = (within ? code.defs.filter((d) => within.has(d)) : code.defs).flatMap((d) => subtree(code, d));
  for (const id of ids) {
    const call = nodes[id];
    if (!isCall(call) || nodes[call.fn]?.kind === "lambda") continue;
    for (const a of call.args) {
      // A lambda of no inputs is a thunk: run once or not at all (first's
      // body and fallback), so moving its work out saves nothing and runs
      // what a fallback may never need (C88).
      const lam = nodes[a];
      if (lam?.kind !== "lambda" || !lam.params.length || handler(call, call.args.indexOf(a))) continue;
      const inside = new Set(subtree({ nodes, defs: [] }, a).filter((x) => nodes[x]?.kind === "binder"));
      lam.params.forEach((p) => inside.add(p));
      const found: Id[] = [];
      // Down the lambda's body, not into lambdas or handlers inside it.
      const walk = (x: Id) => {
        const n = nodes[x];
        if (!n || n.kind === "lambda") return;
        if (isCall(n) && pure(n) && quiet(x) && !subtree({ nodes, defs: [] }, x).some((y) => nodes[y]?.kind === "ref" && inside.has((nodes[y] as NodeOf<"ref">).target)) && !canStop(subtree({ nodes, defs: [] }, x).map((y) => nodes[y]))) {
          found.push(x);
          return;
        }
        if (isCall(n)) { walk(n.fn); n.args.forEach(walk); return; }
        if (n.kind === "match" || n.kind === "fold") { walk(n.scrutinee); n.arms.forEach((arm) => walk((nodes[arm] as NodeOf<"arm">).body)); if (n.kind === "match" && n.otherwise) walk(n.otherwise); return; }
      };
      walk(lam.body);
      if (!found.length) continue;
      // The call keeps its id, so whatever points at it still does: its old
      // contents move to a fresh node, and it becomes the let.
      const moved = freshId();
      nodes[moved] = { ...call, id: moved };
      follow(id, moved);
      typeOf.set(moved, info.typeOf.get(id)!);
      const binders = found.map((x) => {
        const b = freshId();
        nodes[b] = { id: b, kind: "binder" };
        const name = nodes[(nodes[x] as Call).fn];
        names = { ...names, [b]: `${name?.kind === "ref" ? names[name.target] ?? "value" : "value"}, once` };
        const value = freshId();
        nodes[value] = { ...nodes[x], id: value };
        nodes[x] = { id: x, kind: "ref", target: b };
        if (info.embedded?.has(x) || info.reshape?.has(x)) carried = false;
        follow(x, value);
        // Its calls now run where the let is: each callee's row was the
        // lambda's it sat in, and becomes that place's (pure by `quiet`, so
        // the row is only what joined it there; I207, bounce).
        for (const y of subtree({ nodes, defs: [] }, value)) {
          const c = nodes[y];
          if (!isCall(c) || nodes[c.fn]?.kind !== "ref") continue;
          const ft = ty(c.fn);
          if (ft.t === "fn") typeOf.set(c.fn, { ...ft, eff: rowAt(id) });
        }
        typeOf.set(b, info.typeOf.get(x)!);
        typeOf.set(value, info.typeOf.get(x)!);
        return { b, value };
      });
      const let_ = freshId();
      nodes[let_] = { id: let_, kind: "lambda", params: binders.map((x) => x.b), body: moved };
      nodes[id] = { id, kind: "call", fn: let_, args: binders.map((x) => x.value) };
      // The let is called where the call was, so it does what that place does.
      typeOf.set(let_, { t: "fn", params: found.map((x) => info.typeOf.get(x)!), ret: info.typeOf.get(id)!, eff: rowAt(id) });
      hoisted += found.length;
      break;
    }
  }
  if (!hoisted) return { code, info, names, hoisted };
  const out = { nodes, defs: code.defs };
  if (carried && !envSet("TERS_RECHECK")) return { code: out, info: { ...info, typeOf, answered, spread }, names, hoisted };
  const checked = infer(out, names, undefined, info.options);
  // Checked again the same way as the program as it came is, since a check
  // again can find what the first (with its pins) didn't (stage.ts, I121).
  // Only asked when the new check has more errors than the first: it is
  // a whole check of its own (C67).
  if (checked.errors.length > info.errors.length && checked.errors.length > infer(code, names, undefined, info.options).errors.length) return { code, info, names, hoisted: 0 };
  return { code: out, info: checked, names, hoisted };
}
