// Case, graphemes and collation on a target with no host to ask (L214e5,
// TEXT-2026-11-03 "How each target does it"): C and WebAssembly run the
// cases module's own `table uppercase`, `table lowercase`, `table
// graphemes` and `table collated` (cases-source.ts, L214e5b4), written in Ters over tables read off the host. A use
// of the builtin is pointed at the module's definition and the module
// joins the program, so lowering sees plain Ters.

import type { Code, Id } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { CASES, LIBRARY } from "../../ters/src/lang/library.ts";
import { TEXT_OPS } from "../../ters/src/lang/std.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { reachedFrom, reachedWithShows } from "./scalar.ts";
import { dependencies, nodesOfKindIn, nodeValues, subtree, withNodes } from "../../ters/src/model.ts";

// And `sort collated`, sorted by keys worked out once (L288): its
// compares on the table were most of folders' opening.
const SORT_COLLATED = LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === "sort collated")!;
const BY_TABLE: Record<Id, string> = {
  [TEXT_OPS.uppercase]: "table uppercase", [TEXT_OPS.lowercase]: "table lowercase", [TEXT_OPS.graphemes]: "table graphemes", [TEXT_OPS.graphemeCount]: "table grapheme count", [TEXT_OPS.normalized]: "table normalized",
  [TEXT_OPS.collate]: "table collated", [SORT_COLLATED]: "table sort collated",
};
const tables = (): Record<Id, Id> => Object.fromEntries(Object.entries(BY_TABLE).map(([op, name]) =>
  [op, CASES.exports.find((d) => LIBRARY.names[d] === name)!]));

// Only when what `roots` reach uses one: else the program isn't checked
// again (I308: the editor's Build targets waited 2.4 s for the library's
// own uses of uppercase).
export function tableText(code: Code, info: Info, names: Names, roots: Id[]): { code: Code; info: Info; names: Names } {
  const used = (c: Code) => nodesOfKindIn(c.nodes, "ref").filter((n) => n.kind === "ref" && BY_TABLE[n.target]);
  if (!used(reachedWithShows(code, roots, info)).length) return { code, info, names };
  const to = tables();
  const nodes = withNodes(LIBRARY.code.nodes, code.nodes);
  const retargeted = new Set<Id>();
  for (const u of used({ ...code, nodes })) { nodes[u.id] = { ...u, target: to[(u as { target: Id }).target] } as never; retargeted.add(u.id); }
  const defs = [...new Set([...LIBRARY.code.defs, ...code.defs])];
  const all = { ...LIBRARY.names, ...names };
  // Only the library definitions the program reaches, not the whole
  // library, are checked with it.
  const next = reachedFrom({ ...code, nodes, defs }, code.defs);
  // Checked again as the program was (its pins, insiders and library),
  // but for the pins of the library's definitions whose bodies now reach
  // a table's. A pin is what callers see: `collated`'s, a function of the
  // builtin's that always ends, kept `table collated`'s Diverge from its
  // callers, so on WebAssembly its closure gave a status that sort with's
  // didn't take, and the module failed to load (I446).
  const reaches = new Map<Id, boolean>();
  const reach = (d: Id): boolean => {
    const was = reaches.get(d);
    if (was !== undefined) return was;
    reaches.set(d, false);
    const n = next.nodes[d];
    const r = n?.kind === "def" && (subtree(next, d).some((x) => retargeted.has(x)) || [...dependencies(next, d)].some((x) => x !== d && reach(x)));
    reaches.set(d, r);
    return r;
  };
  const pins = info.options?.pins && Object.fromEntries(Object.entries(info.options.pins).filter(([d]) => !(LIBRARY.code.nodes[d] && reach(d))));
  return { code: next, info: infer(next, all, undefined, info.options && { ...info.options, ...(pins ? { pins } : {}), cache: undefined }), names: all };
}
