// What resolve-once.test and resolve-once-edited.test compare: a resolved
// program with its fresh ids replaced by what they name, and the
// definition a node is in.
import type { Code, Id } from "../src/model.ts";
import { nodeIds, parentLookup } from "../src/model.ts";

// What a resolved program is, with fresh ids replaced by what they name.
export function seen(code: Code, before: Code, names: Record<Id, string>, show: (id: Id) => string) {
  const label = (id: Id) => (id in before.nodes ? id : `(${names[id] ?? "new"})`);
  const kept = nodeIds(before.nodes).map((id) => {
    const n = code.nodes[id] as unknown as Record<string, unknown> | undefined;
    if (!n) return `${id} gone`;
    return `${id} ${n.kind} ${typeof n.target === "string" ? label(n.target) : ""} ${show(id)}`;
  });
  const copies = nodeIds(code.nodes).filter((id) => !(id in before.nodes) && code.nodes[id].kind === "def").map((id) => names[id] ?? "?");
  return { kept: kept.sort(), copies: copies.sort(), defs: code.defs.length };
}

// The definition a node is in.
export const defOf = (code: Code, id: Id): Id | undefined => {
  const up = parentLookup(code), defs = new Set(code.defs);
  let at: Id | undefined = id;
  while (at !== undefined && !defs.has(at)) at = up(at);
  return at;
};
