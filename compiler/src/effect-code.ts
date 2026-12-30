// What the passes that turn effects into plain code share (evidence.ts,
// rests.ts, searches.ts).
import { freshId, mapIds, subtree, type Code, type Id, type Node } from "../../ters/src/model.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { makeNodes } from "../../ters/src/lang/make-nodes.ts";
import type { Type } from "../../ters/src/lang/types.ts";

type Names = Record<Id, string>;

// A builtin's own type (its variables its own) naming the effect.
export function namesEffect(t: Type, e: Id): boolean {
  if (t.t === "con") return t.args.some((a) => namesEffect(a, e));
  if (t.t !== "fn") return false;
  return t.eff.effs.includes(e) || t.params.some((p) => namesEffect(p, e)) || namesEffect(t.ret, e);
}

// A node's type, from the library's check where the node is the library's
// (map, sum).
export const typesOf = (info: Info) => (id: Id): Type | undefined => { for (let i: Info | undefined = info; i; i = i.layer) { const t = i.typeOf.get(id); if (t) return t; } return undefined; };

// The program a pass is making: `made`'s nodes, definitions and names.
interface Made { nodes: Record<Id, Node>; defs: Id[]; names: Names }

// A copy with fresh ids, `orig` mapping them to the ones checked. Copied
// from the program as checked: a definition rewritten in place may be
// copied too.
export const copier = (code: Code, names: Names, made: Made) => (root: Id, orig: Map<Id, Id>): Id => {
  const inside = subtree(code, root);
  const fresh = new Map<Id, Id>();
  for (const id of inside) { const f = freshId(); fresh.set(id, f); orig.set(f, id); if (names[id]) made.names[f] = names[id]; }
  for (const id of inside) { const m = mapIds(code.nodes[id], (x) => fresh.get(x) ?? x); made.nodes[m.id] = m; }
  return fresh.get(root)!;
};

// The cases given to the code: through a definition, not a lambda called
// where it is written, which the checker reads as a let and generalizes (a
// case answering 12 for a Float64 would be an Int).
export function caseGiver(effect: string, made: Made) {
  const { binder, ref, call, lambda } = makeNodes(made.nodes, made.names);
  const helpers = new Map<number, Id>();
  return (body: Id, cases: Id[]): Id => {
    if (!helpers.has(cases.length)) {
      const d = freshId(), f = binder("code"), xs = cases.map(() => binder("case"));
      made.nodes[d] = { id: d, kind: "def", body: lambda([f, ...xs], call(ref(f), xs.map(ref))) } as Node;
      made.defs.push(d);
      made.names[d] = `given ${effect} cases`;
      helpers.set(cases.length, d);
    }
    return call(ref(helpers.get(cases.length)!), [body, ...cases]);
  };
}
