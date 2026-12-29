// A record's List field used only as a set (I1405, GAPS round 29 MK7):
// written onto with cons, asked `contains`, and passed along, never
// walked, matched, shown or compared. marks' `slugs`, the heading ids
// given so far: `fresh` asks `contains(taken, id)` for `id`, `id-2`,
// `id-3` and on, each a scan of every id, quadratic in the headings
// (19% of the core profile at 1,000 sections). The field is made a Set of
// the same items, which the chooser stores as it stores any Set (a hash
// table where it pays, C358): cons(x, l) is add item(l, x), nil the empty
// set, contains(l, x) has item(l, x).
//
// The program means the same: only `contains` ever reads the items, and
// whether a list holds an item is whether the set of its items does;
// order and repeats, which the set forgets, are never read. Each
// definition the field's value is handed to must use its input only so
// too, and be given such a value at every call. The program is checked
// again; where it doesn't check it is left as it was.

import type { Code, Id, Node, NodeOf } from "../../ters/src/model.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { freshId, idsOver, isCall, copyNodes, nodesOfKind, parentLookup, refsTo, subtreeKept } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { preludeDef } from "../../ters/src/lang/arith.ts";
import { originalOf } from "../../ters/src/lang/prelude-ids.ts";
import { CONS, NIL } from "../../ters/src/lang/std.ts";
import { envSet } from "./zero-parts.ts";

const LIST_T = "std.list", SET_T = "std.set";
// Items a set can hold as a list compares them: plain texts and whole numbers.
const KEYS = new Set(["type.string", "type.int"]);

// `ownDefs`: the program's own definitions; only their types' fields are
// made sets.
export function listsAsSets(code: Code, info: Info, names: Names, ownDefs: readonly Id[]): { code: Code; info: Info; names: Names } {
  if (envSet("TERS_NO_LIST_SETS")) return { code, info, names };
  const CONTAINS = preludeDef("contains"), HAS = preludeDef("has item"), ADD = preludeDef("add item"), EMPTY = preludeDef("empty set");
  if (!CONTAINS || !HAS || !ADD || !EMPTY) return { code, info, names };
  const nodes = code.nodes;
  // The record fields of type List of a key, in the program's own types:
  // found first, in the own definitions alone, so a program with none
  // (most) walks nothing else (L266af part 4: machine's edits paid 160 ms
  // for the walks below).
  const fields: { field: Id; variant: Id; at: number; type: Id }[] = [];
  const seen = new Set<Id>();
  for (const d of ownDefs) for (const id of subtreeKept(code, d)) {
    const n = nodes[id];
    if (n?.kind !== "variant" || seen.has(id)) continue;
    seen.add(id);
    (n as NodeOf<"variant">).fields.forEach((f, at) => {
      const fn = nodes[f] as NodeOf<"field"> | undefined, t = fn ? nodes[fn.type] : undefined;
      if (t?.kind !== "tref" || (t as { target: Id }).target !== LIST_T) return;
      const arg = nodes[(t as { args: Id[] }).args[0]];
      if (arg?.kind === "tref" && KEYS.has((arg as { target: Id }).target) && !(arg as { args: Id[] }).args.length) fields.push({ field: f, variant: id, at, type: fn!.type });
    });
  }
  if (!fields.length) return { code, info, names };
  // Who holds each node, the refs to each, and each definition's lambda's
  // inputs, found by index (model.ts), which an edit's compile makes for
  // the nodes it changed alone (C415: walking every node here was 0.1 s of
  // machine's edits).
  const parent = parentLookup(code);
  const refs = (t: Id) => refsTo(nodes, t).filter((id) => { const n = nodes[id]; return n?.kind === "ref" && n.target === t; });
  const calledBy = (id: Id) => { const c = nodes[parent(id) ?? ""]; return isCall(c) && c.fn === id ? c : undefined; };
  const ref = (id: Id | undefined) => { const n = id ? nodes[id] : undefined; return n?.kind === "ref" ? (n as NodeOf<"ref">).target : undefined; };
  const inputOf = new Map<Id, { def: Id; j: number }>(), lambdaOf = new Map<Id, NodeOf<"lambda">>();
  for (const d of ownDefs) {
    const b = nodes[(nodes[d] as NodeOf<"def">)?.body ?? ""];
    if (b?.kind === "lambda") { lambdaOf.set(d, b as NodeOf<"lambda">); (b as NodeOf<"lambda">).params.forEach((p, j) => inputOf.set(p, { def: d, j })); }
  }
  const observed = observing(code, info, parent);
  const out: Code = { nodes: copyNodes(nodes), defs: [...code.defs] };
  const add = (x: Omit<Node, "id">) => { const nid = freshId(); out.nodes[nid] = { id: nid, ...x } as Node; return nid; };
  // The variants the program matches on. The library can't match on one of
  // the program's, so its arms are left out where the nodes sit over its.
  let on: Set<Id> | undefined;
  const matched = () => {
    if (on) return on;
    const mine = idsOver(nodes, LIBRARY.code.nodes);
    on = new Set();
    for (const n of mine ? [...mine].map((id) => nodes[id]) : nodesOfKind(code, "arm")) if (n?.kind === "arm" && n.variant) on.add(n.variant);
    return on;
  };
  let made = 0;
  for (const F of fields) {
    // The inputs the field's value is handed to, grown as they are met.
    const inputs = new Set<Id>(), rewrites = new Map<Id, "add" | "has" | "empty">();
    let ok = true;
    // A value of the field: its read, nil, cons onto one, or such an input.
    const valued = (e: Id): boolean => {
      const n = nodes[e];
      if (n?.kind === "ref" && (n as NodeOf<"ref">).target === NIL) { rewrites.set(e, "empty"); return true; }
      if (n?.kind === "ref" && inputs.has((n as NodeOf<"ref">).target)) return true;
      if (n?.kind === "ref" && inputOf.has((n as NodeOf<"ref">).target)) { take((n as NodeOf<"ref">).target); return ok; }
      if (!isCall(n) || !n.args) return false;
      const t = ref(n.fn);
      if (t === F.field && n.args.length === 1) return true;
      if (t === CONS && n.args.length === 2 && valued(n.args[1])) { rewrites.set(e, "add"); return true; }
      return false;
    };
    // Where a value of the field may go: the field of a new record, the
    // list asked `contains`, the tail of a cons that goes so, or an input
    // used only so.
    const goesWell = (e: Id): boolean => {
      const p = parent(e), pn = p ? nodes[p] : undefined;
      if (!pn || !isCall(pn) || !pn.args) return false;
      const t = ref(pn.fn), j = pn.args.indexOf(e);
      if (t === F.variant && j === F.at) return true;
      if (t && originalOf(t) === CONTAINS && j === 0 && pn.args.length === 2) { rewrites.set(p!, "has"); return true; }
      if (t === CONS && j === 1) return goesWell(p!);
      const lam = t ? lambdaOf.get(t) : undefined;
      if (lam && j >= 0 && j < lam.params.length && pn.args.length === lam.params.length) { take(lam.params[j]); return ok; }
      return false;
    };
    // An input taken as a value of the field: every call of its definition
    // gives one there, and every use of it goes well.
    const take = (p: Id) => {
      if (inputs.has(p) || !ok) return;
      inputs.add(p);
      const at = inputOf.get(p);
      if (!at) { ok = false; return; }
      // (One used other than called may be given anything.)
      const calls = refs(at.def).map(calledBy);
      for (const c of calls) if (!c?.args || c.args.length !== lambdaOf.get(at.def)!.params.length || !valued(c.args[at.j])) { ok = false; return; }
      for (const id of refs(p)) if (!goesWell(id)) { ok = false; return; }
    };
    // Every read of the field goes well; every record made gives a value of it.
    if (matched().has(F.variant)) ok = false;
    for (const id of refs(F.field)) {
      if (!ok) break;
      const p = parent(id), pn = p ? nodes[p] : undefined;
      if (!pn || !isCall(pn) || pn.fn !== id || pn.args?.length !== 1 || !goesWell(p!)) ok = false;
    }
    for (const id of refs(F.variant)) {
      if (!ok) break;
      const p = parent(id), pn = p ? nodes[p] : undefined;
      if (!pn || !isCall(pn) || pn.fn !== id || !pn.args || !valued(pn.args[F.at])) ok = false;
    }
    // Nor is a record of it shown, compared or turned into text whole,
    // which would read the order and repeats.
    if (!ok || observed(nodes[parent(F.variant) ?? ""] ? parent(F.variant)! : F.variant)) continue;
    // Its rewrite: the field a Set, each step its set's.
    const ft = out.nodes[F.type] as Node & { target: Id };
    out.nodes[F.type] = { ...ft, target: SET_T } as Node;
    // (By id: the refs come in no set order, and the nodes made are named
    // by the order they are made in.)
    for (const [e, how] of [...rewrites].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const n = nodes[e];
      if (how === "empty") out.nodes[e] = { ...n, target: EMPTY } as Node;
      else if (how === "add" && isCall(n) && n.args) out.nodes[e] = { ...n, fn: add({ kind: "ref", target: ADD } as Omit<Node, "id">), args: [n.args[1], n.args[0]] } as Node;
      else if (how === "has" && isCall(n)) out.nodes[e] = { ...n, fn: add({ kind: "ref", target: HAS } as Omit<Node, "id">) } as Node;
    }
    made++;
  }
  if (!made) return { code, info, names };
  const checked = infer(out, names, undefined, info.options);
  if (envSet("TERS_LIST_SETS_DEBUG")) console.error(`lists as sets: ${made}${checked.errors.length > info.errors.length ? " (doesn't check, left)" : ""}`);
  return checked.errors.length <= info.errors.length ? { code: out, info: checked, names } : { code, info, names };
}

// Whether a value of the record type (the typedef holding the variant) is
// handed whole to show, equal, compare or a text of it anywhere: by the
// checked types of the builtins' arguments. The calls of those builtins
// found once, each type asked of them after.
function observing(code: Code, info: Info, parent: (id: Id) => Id | undefined): (typedef: Id) => boolean {
  const watchers = new Set(["showAny", "equal", "notEqual", "compare", "caseName", "json.of", "fields.mapped", "fields.listed"].map((op) => `builtin.${op}`));
  let watched: readonly Id[] | null = null;
  const watchedArgs = () => (watched ??= [...watchers].flatMap((w) => refsTo(code.nodes, w)).flatMap((id) => {
    const r = code.nodes[id], c = code.nodes[parent(id) ?? ""];
    return r?.kind === "ref" && watchers.has(r.target) && isCall(c) && c.fn === id ? c.args ?? [] : [];
  }));
  return (typedef) => {
    const def = parent(typedef);
    if (!def) return true;
    const mentions = (t: unknown): boolean => {
      if (!t || typeof t !== "object") return false;
      const x = info.subst.zonk(t as Parameters<typeof info.subst.zonk>[0]) as unknown as { t: string; id?: string; args?: unknown[]; params?: unknown[]; ret?: unknown };
      return (x.t === "con" && (x.id === def || (x.args ?? []).some(mentions))) || (x.t === "fn" && [...(x.params ?? []), x.ret].some(mentions));
    };
    return watchedArgs().some((a) => mentions(info.typeOf.get(a)));
  };
}
