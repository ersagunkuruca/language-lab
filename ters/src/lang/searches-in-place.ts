// A search given by name, `all(meeting)` or `count(pairs)`, written in
// place as the function calling it, `all(() => meeting())` (I491): the
// compilers lower first, optional, all and count over a search written in
// place, and refused one given as a name ("a search that isn't written in
// place"). The evaluator ran both alike; so does everything now.

import type { Code, Id, Node } from "../model.ts";
import { copyNodes, freshId, isCall, nodesWhere } from "../model.ts";
import type { Names } from "../presentation.ts";
import { inferRewritten, type Info } from "./infer.ts";
import { S } from "./std.ts";

const SEARCHES = new Set<Id>([S.first, S.optional, S.all, S.count]);

// The calls with a search given as a name.
const named = (code: Code) => nodesWhere(code, "searches given by name", (n) => {
  if (!isCall(n)) return false;
  const f = code.nodes[n.fn];
  return f?.kind === "ref" && SEARCHES.has(f.target) && n.args.some((a) => code.nodes[a]?.kind === "ref");
}, ["call"]);

export const usesSearchesByName = (code: Code) => named(code).length > 0;

export function searchesInPlace(code: Code, info: Info, names: Names): { code: Code; info: Info; names: Names } {
  const found = named(code);
  if (!found.length) return { code, info, names };
  const nodes = copyNodes(code.nodes);
  const put = (n: Node) => { nodes[n.id] = n; return n.id; };
  for (const id of found) {
    const c = code.nodes[id];
    if (!isCall(c)) continue;
    const args = c.args.map((a) => {
      const r = code.nodes[a];
      if (r?.kind !== "ref") return a;
      const fn = put({ id: freshId(), kind: "ref", target: r.target } as Node);
      const body = put({ id: freshId(), kind: "call", fn, args: [] } as Node);
      return put({ id: freshId(), kind: "lambda", params: [], body } as Node);
    });
    nodes[c.id] = { ...c, args } as Node;
  }
  const next: Code = { ...code, nodes };
  return { code: next, info: inferRewritten(code, next, names, info, found, []), names };
}
