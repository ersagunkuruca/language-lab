// A definition nested very deep, as several (I9011).
//
// Lowering and the passes after it walk an expression by recursion, a few
// JavaScript frames per level, so one nested about 300 levels, as a tool
// writes a long sum, ran them out of stack. Rather than give each of some
// eighty walks a stack of its own, a definition deeper than any a person
// writes is cut before they see it: every PIECE levels, from the innermost
// out, what is there becomes a definition of its own given what it uses
// from around it (lambda lifting, Johnsson 1985, as in lift-lets.ts), and a
// call of it stands in its place. What runs is the same, in the same order,
// and no walk goes deeper than a piece.
//
// The types are the check's own: a piece takes its variables' types to its
// expression's, and does at most what the function around it does.

import { children, conditionResults, copyNodes, freshId, isCall, isUse, subtree, subtreeKept, useTarget, type Code, type Id, type Node, type NodeOf } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { freeVars, OverMap, type Row, type Type } from "../../ters/src/lang/types.ts";

// Levels past which a definition is cut, and those of each piece. The
// library's deepest has 134.
const DEEPEST = 250, PIECE = 100;

// The definitions made here, by id.
const made = new Set<Id>();
// One of them: put back in place where it is called, it would be as deep
// again (inline-small.ts). So would a copy of one at a type (arith.ts).
export const isPiece = (def: Id): boolean => made.size > 0 && made.has(typedOriginalOf(def));
// The calls of pieces a definition makes itself.
export function pieceCalls(code: Code, def: Id): { call: NodeOf<"call">; piece: Id }[] {
  if (!made.size) return [];
  return subtree(code, def).flatMap((x) => {
    const n = code.nodes[x], fn = n.kind === "call" ? code.nodes[n.fn] : undefined;
    return n.kind === "call" && fn?.kind === "ref" && isPiece(fn.target) ? [{ call: n, piece: fn.target }] : [];
  });
}

export function splitDeep(code: Code, info: Info, names: Names): { code: Code; info: Info; names: Names } {
  const deep = code.defs.filter((d) => code.nodes[d]?.kind === "def" && subtreeKept(code, d).length > DEEPEST && heights(code, d).get(d)! > DEEPEST);
  if (!deep.length) return { code, info, names };
  const backwards = new Set<Id>();
  for (const d of code.defs) for (const x of subtree(code, d)) { const n = code.nodes[x]; if (isUse(n)) backwards.add(useTarget(code.nodes, n)); }
  const nodes: Record<Id, Node> = copyNodes(code.nodes), defs = [...code.defs], outNames: Names = { ...names };
  const typeOf = new OverMap(info.typeOf), schemes = new Map(info.schemes);
  const effectOf = new Map(code.defs.flatMap((d) => { const n = code.nodes[d]; return n?.kind === "typedef" && n.effect ? n.variants.map((v) => [v, n] as const) : []; }));
  // What a match's scrutinee may do where the match may do `row`: a
  // handler's, its effect as well. Not known (null, so nothing under it is
  // cut) where the effect has types or the handler a name.
  const handled = (n: NodeOf<"match">, row: Row | null): Row | null => {
    const e = n.arms.map((a) => effectOf.get((nodes[a] as NodeOf<"arm">).variant)).find((e) => e);
    if (!e || !row) return row;
    return n.name || e.params.length ? null : { ...row, effs: [...row.effs.filter((x) => x !== e.id), e.id] };
  };
  const typed = (id: Id): Type => info.subst.zonk(typeOf.get(id)!);
  for (const d of deep) {
    // One run backwards is read whole, and one generic in a number is cut
    // once arith.ts has made it at each type.
    const sc = info.schemes.get(d);
    if (!sc || sc.arith?.length || sc.less?.length || sc.ordered?.length || sc.needs?.length || backwards.has(d) || conditionResults(code.nodes, d)) continue;
    const order = subtree(code, d), parent = new Map<Id, Id>(), rowAt = new Map<Id, Row | null>(), own = new Set<Id>(), height = new Map<Id, number>();
    for (const x of order) {
      const n = nodes[x], t = n.kind === "lambda" ? typed(x) : undefined;
      // What the code under x may do: its function's row.
      const row = t?.t === "fn" ? t.eff : rowAt.get(x) ?? null;
      for (const c of children(n)) { parent.set(c, x); rowAt.set(c, n.kind === "match" && c === n.scrutinee ? handled(n, row) : row); }
    }
    let count = 0;
    for (const x of order.reverse()) {
      const n = nodes[x], under = children(n);
      // A piece that calls the definition would make its loop two functions,
      // and one that may not end would spend from a budget once more.
      if (n.kind === "ref" ? n.target === d || info.divergent.has(n.target) : under.some((c) => own.has(c))) own.add(x);
      const h = 1 + under.reduce((m, c) => Math.max(m, height.get(c) ?? 0), 0);
      height.set(x, h);
      const p = parent.get(x), pn = p ? nodes[p] : undefined, row = rowAt.get(x);
      if (h < PIECE || own.has(x) || !row || !pn || pn.kind === "def" || (isCall(pn) && pn.fn === x)) continue;
      if (!(isCall(n) && !isUse(n)) && n.kind !== "match" && n.kind !== "fold") continue;
      const free = freeIn({ nodes, defs }, x);
      if (free.some((b) => !typeOf.has(b))) continue;
      const params = free.map((b): Id => { const id = freshId(); nodes[id] = { ...(nodes[b] as NodeOf<"binder">), id }; typeOf.set(id, typed(b)); if (outNames[b]) outNames[id] = outNames[b]; return id; });
      const along = new Map(free.map((b, i) => [b, params[i]]));
      for (const y of subtree({ nodes, defs }, x)) { const m = nodes[y]; if (m.kind === "ref" && along.has(m.target)) nodes[y] = { ...m, target: along.get(m.target)! }; }
      const piece = freshId(), lam = freshId(), call = freshId(), fn = freshId();
      const t: Type = { t: "fn", params: free.map(typed), ret: typed(x), eff: info.subst.zonkRow(row) };
      nodes[lam] = { id: lam, kind: "lambda", params, body: x };
      nodes[piece] = { id: piece, kind: "def", body: lam };
      nodes[fn] = { id: fn, kind: "ref", target: piece };
      const args = free.map((b) => { const id = freshId(); nodes[id] = { id, kind: "ref", target: b }; typeOf.set(id, typed(b)); return id; });
      nodes[call] = { id: call, kind: "call", fn, args };
      for (const id of [piece, lam, fn]) typeOf.set(id, t);
      typeOf.set(call, typed(x));
      const f = freeVars(t, info.subst);
      schemes.set(piece, { vars: [...f.vars], rows: [...f.rows], type: t });
      nodes[p!] = repointed(pn, x, call);
      defs.push(piece);
      made.add(piece);
      outNames[piece] = `${names[d] ?? "a definition"}, part ${++count}`;
      height.set(call, 2);
      height.set(x, 2);
    }
  }
  return { code: { nodes, defs }, info: { ...info, typeOf, schemes }, names: outNames };
}

// The levels under each node of d, itself one.
function heights(code: Code, d: Id): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const x of subtree(code, d).reverse()) out.set(x, 1 + children(code.nodes[x]).reduce((m, c) => Math.max(m, out.get(c) ?? 0), 0));
  return out;
}

// The binders x uses from around it, in the order it uses them.
function freeIn(code: Code, x: Id): Id[] {
  const inside = subtree(code, x), bound = new Set(inside.filter((y) => code.nodes[y]?.kind === "binder")), out = new Set<Id>();
  for (const y of inside) { const n = code.nodes[y]; if (n?.kind === "ref" && code.nodes[n.target]?.kind === "binder" && !bound.has(n.target)) out.add(n.target); }
  return [...out];
}

// n with its part `from` now `to`.
function repointed(n: Node, from: Id, to: Id): Node {
  const at = (v: unknown): unknown => v === from ? to : Array.isArray(v) ? v.map(at) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, w]) => [k, at(w)])) : v;
  return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, k === "id" || k === "kind" ? v : at(v)])) as unknown as Node;
}
