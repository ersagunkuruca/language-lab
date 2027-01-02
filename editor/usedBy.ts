// Where a definition is used (I4070): each call or match of it in the
// program's other definitions, in the order the program lists them and the
// text reads. Of a data type, where its cases are made or matched, its
// fields read, or the type itself is a field's.
import { subtree, type Code, type Id, type NodeOf } from "../ters/src/model.ts";
import { parentsOf } from "./selection.ts";

export type UseAt = { def: Id; at: Id };

export function usedBy(code: Code, defs: Id[], of: Id): UseAt[] {
  const body = code.nodes[(code.nodes[of] as NodeOf<"def"> | undefined)?.body ?? ""];
  const names = new Set([of]);
  if (body?.kind === "typedef") for (const v of body.variants) { names.add(v); for (const f of (code.nodes[v] as NodeOf<"variant">).fields) names.add(f); }
  const ps = parentsOf(code), out: UseAt[] = [];
  for (const def of defs) {
    // A definition calling itself isn't news.
    if (def === of) continue;
    const seen = new Set<Id>();
    for (const id of subtree(code, def)) {
      const n = code.nodes[id], up = ps.get(id);
      let at: Id | null = null;
      if (n?.kind === "ref" && names.has(n.target)) at = up?.slot === "fn" ? up.parent : id;
      else if (n?.kind === "arm" && names.has(n.variant)) at = up?.parent ?? id;
      else if (n?.kind === "tref" && names.has(n.target)) {
        at = id;
        for (let p = up; p && code.nodes[at]?.kind !== "field"; p = ps.get(p.parent)) at = p.parent;
      }
      if (at && !seen.has(at)) { seen.add(at); out.push({ def, at }); }
    }
  }
  return out;
}
