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
//
// A piece that ends by calling the definition again (a long table of cases,
// one of them the loop's next round) would make its loop two functions,
// each keeping the other's frame. Such a piece gives what to do next
// instead: `done` with its answer, or `again` with the next inputs, and the
// definition, matching on that, makes the call itself, last, as it did (a
// trampoline: Ganz, Friedman and Wand, "Trampolined style", ICFP 1999).

import { children, conditionResults, copyNodes, freshId, isCall, isUse, layerOf, ownDownTo, parentLookup, subtree, subtreeKept, useTarget, type Code, type Id, type Node, type NodeData, type NodeOf } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { typedOriginalOf } from "../../ters/src/lang/prelude-ids.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { freeVars, OverMap, writtenRow, type Row, type Type } from "../../ters/src/lang/types.ts";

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
  const shallow = asInLibrary(code);
  const deep = code.defs.filter((d) => !shallow(d) && code.nodes[d]?.kind === "def" && subtreeKept(code, d).length > DEEPEST && heights(code, d).get(d)! > DEEPEST);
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
  // The parts of x whose answer is x's: a match's cases, but not a
  // handler's, and what follows a let.
  const lastIn = (x: Id): Id[] => {
    const n = nodes[x], f = n.kind === "call" ? nodes[n.fn] : undefined;
    if (f?.kind === "lambda") return [f.body];
    if (n.kind !== "match" || n.arms.some((a) => effectOf.has((nodes[a] as NodeOf<"arm">).variant))) return [];
    return [...n.arms.map((a) => (nodes[a] as NodeOf<"arm">).body), ...(n.otherwise ? [n.otherwise] : [])];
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
    // Where the definition calls itself last (a round of its loop), and the
    // nodes holding a round.
    const whole = (nodes[d] as NodeOf<"def">).body!, lam0 = nodes[whole], inputs: Id[] = lam0.kind === "lambda" ? lam0.params : [];
    const last = new Set<Id>(), rounds = new Set<Id>();
    if (lam0.kind === "lambda") for (const todo = [lam0.body]; todo.length;) { const x = todo.pop()!; last.add(x); todo.push(...lastIn(x)); }
    const isRound = (x: Id): boolean => { const n = nodes[x], f = n.kind === "call" ? nodes[n.fn] : undefined; return n.kind === "call" && f?.kind === "ref" && f.target === d && n.args?.length === inputs.length; };
    const node = (n: NodeData, t?: Type, name?: string): Id => { const id = freshId(); nodes[id] = { ...n, id } as Node; if (t) typeOf.set(id, t); if (name) outNames[id] = name; return id; };
    const pure = (params: Type[], ret: Type): Type => ({ t: "fn", params, ret, eff: writtenRow() });
    const applied = (target: Id, args: Id[], ret: Type): Id => node({ kind: "call", fn: node({ kind: "ref", target }, pure(args.map(typed), ret)), args }, ret);
    // What a piece with a round in it gives, a type made for the definition.
    let next: { type: Id; done: Id; again: Id } | null = null;
    const nextOf = () => {
      if (next) return next;
      const vars = [node({ kind: "binder" }, undefined, "answer"), ...inputs.map((b) => node({ kind: "binder" }, undefined, names[b] ?? "input"))];
      const fields = vars.map((v) => node({ kind: "field", type: node({ kind: "tref", target: v, args: [] }) }, undefined, outNames[v]));
      const done = node({ kind: "variant", fields: [fields[0]] }, undefined, "done"), again = node({ kind: "variant", fields: fields.slice(1) }, undefined, "again");
      const type = node({ kind: "def", body: node({ kind: "typedef", params: vars, variants: [done, again] }) }, undefined, `${names[d] ?? "a definition"}, next`);
      defs.push(type);
      return (next = { type, done, again });
    };
    // x giving what to do next, of type t, each of its last steps in place.
    const giving = (x: Id, t: Type): Id => {
      const { done, again } = nextOf(), n = nodes[x];
      if (isRound(x)) {
        const f = (n as NodeOf<"call">).fn;
        nodes[f] = { ...(nodes[f] as NodeOf<"ref">), target: again };
        typeOf.set(f, pure(inputs.map(typed), t));
        typeOf.set(x, t);
        return x;
      }
      if (!lastIn(x).length) return applied(done, [x], t);
      typeOf.set(x, t);
      if (n.kind === "match") {
        for (const a of n.arms) { const m = nodes[a] as NodeOf<"arm">; nodes[a] = { ...m, body: giving(m.body, t) }; }
        if (n.otherwise) nodes[x] = { ...n, otherwise: giving(n.otherwise, t) };
      } else if (n.kind === "call") {
        const l = nodes[n.fn] as NodeOf<"lambda">, lt = typed(n.fn);
        nodes[n.fn] = { ...l, body: giving(l.body, t) };
        if (lt.t === "fn") typeOf.set(n.fn, { ...lt, ret: t });
      }
      return x;
    };
    // A piece's call matched on, of answers of type t: its answer, or the
    // definition called again.
    const going = (call: Id, t: Type): Id => {
      const { done, again } = nextOf(), v = node({ kind: "binder" }, t), bs = inputs.map((b) => node({ kind: "binder" }, typed(b)));
      const round = node({ kind: "call", fn: node({ kind: "ref", target: d }, typed(whole)), args: bs.map((b) => node({ kind: "ref", target: b }, typed(b))) }, t);
      const arms = [node({ kind: "arm", variant: done, binds: [v], results: [], body: node({ kind: "ref", target: v }, t) }), node({ kind: "arm", variant: again, binds: bs, results: [], body: round })];
      const m = node({ kind: "match", scrutinee: call, arms, otherwise: null }, t);
      last.add(m); rounds.add(m);
      return m;
    };
    for (const x of order.reverse()) {
      const n = nodes[x], under = children(n);
      // A piece that calls the definition, but as its last step, would make
      // its loop two functions, and one that may not end would spend from a
      // budget once more.
      if (last.has(x) && isRound(x) && !(n as NodeOf<"call">).args!.some((c) => own.has(c) || rounds.has(c))) rounds.add(x);
      else if (n.kind === "ref" ? n.target === d || info.divergent.has(n.target) : under.some((c) => own.has(c))) own.add(x);
      else if (under.some((c) => rounds.has(c))) rounds.add(x);
      const h = 1 + under.reduce((m, c) => Math.max(m, height.get(c) ?? 0), 0);
      height.set(x, h);
      const p = parent.get(x), pn = p ? nodes[p] : undefined, row = rowAt.get(x);
      if (h < PIECE || own.has(x) || !row || !pn || pn.kind === "def" || (isCall(pn) && pn.fn === x)) continue;
      if (!(isCall(n) && !isUse(n)) && n.kind !== "match" && n.kind !== "fold") continue;
      const looping = rounds.has(x), gives = typed(x);
      if (looping && (!last.has(x) || isRound(x) || inputs.some((b) => !typeOf.has(b)))) continue;
      const free = freeIn({ nodes, defs }, x);
      if (free.some((b) => !typeOf.has(b))) continue;
      if (looping) giving(x, { t: "con", id: nextOf().type, args: [gives, ...inputs.map(typed)] });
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
      const put = looping ? going(call, gives) : call;
      nodes[p!] = repointed(nodes[p!], x, put);
      defs.push(piece);
      made.add(piece);
      outNames[piece] = `${names[d] ?? "a definition"}, part ${++count}`;
      height.set(put, looping ? 4 : 2);
      height.set(x, 2);
    }
  }
  return { code: { nodes, defs }, info: { ...info, typeOf, schemes }, names: outNames };
}

// Which definitions are the library's as it has them, so none is deep:
// those with no node of the program's own in them. (Walking them all was
// most of what this step took.)
function asInLibrary(code: Code): (d: Id) => boolean {
  const lib = layerOf(code), own = lib && ownDownTo(code.nodes, lib.nodes);
  if (!lib || !own) return () => false;
  const parent = parentLookup(lib), touched = new Set<Id>();
  for (const id of own) if (lib.nodes[id] !== undefined && code.nodes[id] !== lib.nodes[id]) {
    let top = id;
    for (let p = parent(top); p !== undefined; p = parent(top)) top = p;
    touched.add(top);
  }
  return (d) => lib.nodes[d] !== undefined && !touched.has(d);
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
