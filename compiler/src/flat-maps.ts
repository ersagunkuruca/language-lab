// A flat map of a function that only computes, written out as the
// flatten of a map (I1253, GAPS round 28 D4): the map is then one a
// target shares out by items (C42 in JavaScript, L101 on C's threads),
// each item's list made on a thread, where the flat map as a call of its
// own was not shared at all and only the maps inside each item's
// function were, one after another, each waiting for its slowest run.
// distances' `pair distances` (every pair, row i holding n − i − 1 of
// them) shared each row's map in turn: 72 waits, the last items of each
// row leaving threads idle. Shared by its rows, the long rows first, each
// thread takes the next row as it frees up. The map is left a map, not
// made one fold with flatten, where its function's lists are made by
// shared maps (fuse-steps.ts, by FLAT_MAP_ITEMS).
//
// `flat map(xs, f)` is `flatten(map(xs, f))` in the prelude, so the
// rewrite changes no answer; it is made only where the map so written is
// one the targets share (pure-branches.ts `parallelLists`), and the
// program is checked again, left as it was where it doesn't check.

import type { Code, Id, Node } from "../../ters/src/model.ts";
import { freshId, isCall, copyNodes, subtree } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { preludeDef } from "../../ters/src/lang/arith.ts";
import { originalOf } from "../../ters/src/lang/prelude-ids.ts";
import { parallelLists } from "../../ters/src/lang/pure-branches.ts";
import { envSet } from "./zero-parts.ts";

// The functions of the flat maps so written: fuse-steps.ts leaves their
// maps maps, not made one fold with flatten.
export const FLAT_MAP_ITEMS = new Set<Id>();

// `own`: the program's own definitions, whose flat maps are the ones
// written so (the library's stay as they are).
export function flatMapsShared(code: Code, info: Info, names: Names, own: readonly Id[]): { code: Code; info: Info; names: Names } {
  if (envSet("TERS_NO_FLAT_MAPS")) return { code, info, names };
  const FLAT_MAP = preludeDef("flat map"), FLATTEN = preludeDef("flatten"), MAP = preludeDef("map");
  if (!FLAT_MAP || !FLATTEN || !MAP || !code.nodes[FLATTEN] || !code.nodes[MAP]) return { code, info, names };
  const out: Code = { nodes: copyNodes(code.nodes), defs: [...code.defs] };
  const add = (x: Omit<Node, "id">) => { const nid = freshId(); out.nodes[nid] = { id: nid, ...x } as Node; return nid; };
  const refTo = (f: Id, d: Id) => { const r = code.nodes[f]; return r?.kind === "ref" && originalOf(r.target) === d; };
  // Each call of flat map given a lambda written in place: its map, a new
  // node, the call itself made flatten's below.
  const maps = new Map<Id, Id>();
  for (const id of new Set(own.flatMap((d) => (code.nodes[d] ? subtree(code, d) : [])))) {
    const n = code.nodes[id];
    if (!isCall(n) || !n.args || n.args.length !== 2) continue;
    if (!refTo(n.fn, FLAT_MAP)) continue;
    const l = code.nodes[n.args[1]];
    if (l?.kind !== "lambda" || l.params.length !== 1) continue;
    maps.set(id, add({ kind: "call", fn: add({ kind: "ref", target: MAP } as Omit<Node, "id">), args: [...n.args] } as Omit<Node, "id">));
  }
  // The flatten of a map as the program wrote it (I5003): nothing to
  // rewrite, only its map to be left one where a target shares it.
  const written = new Map<Id, Id>();
  for (const id of new Set(own.flatMap((d) => (code.nodes[d] ? subtree(code, d) : [])))) {
    const n = code.nodes[id];
    if (!isCall(n) || n.args?.length !== 1 || !refTo(n.fn, FLATTEN)) continue;
    const m = code.nodes[n.args[0]];
    if (isCall(m) && m.args?.length === 2 && refTo(m.fn, MAP) && code.nodes[m.args[1]]?.kind === "lambda") written.set(m.id, m.args[1]);
  }
  if (!maps.size && !written.size) return { code, info, names };
  // Only those whose map a target shares: the lambda's body is the same
  // nodes as before, so the program's own check answers for it.
  const shared = parallelLists(out, info, true);
  // Only where each item makes a list with a shared map of its own, in
  // the function or a definition of the program's it calls: then sharing
  // the items spares a wait for each. An item giving a list of one or two
  // (plotter's `crossings`) is quicker made one fold with flatten.
  const mine = new Set(own);
  const mapsInside = (g: Id): boolean => {
    const seen = new Set<Id>(), todo = [g];
    for (let at = 0; at < todo.length; at++) for (const id of subtree(code, todo[at])) {
      if (shared.get(id) === "map") return true;
      const r = code.nodes[id], d = r?.kind === "ref" && mine.has(r.target) ? code.nodes[r.target] : undefined;
      if (d?.kind === "def" && d.body && !seen.has(d.id)) { seen.add(d.id); todo.push(d.body); }
    }
    return false;
  };
  for (const [m, g] of written) if (shared.get(m) === "map" && mapsInside(g)) {
    FLAT_MAP_ITEMS.add(g);
    if (envSet("TERS_FLAT_MAPS_DEBUG")) console.error("flatten of a shared map kept");
  }
  let made = 0;
  for (const [id, mapped] of maps) {
    if (shared.get(mapped) !== "map") { delete out.nodes[mapped]; continue; }
    const n = code.nodes[id];
    if (!isCall(n)) continue;
    out.nodes[id] = { ...n, fn: add({ kind: "ref", target: FLATTEN } as Omit<Node, "id">), args: [mapped] } as Node;
    FLAT_MAP_ITEMS.add(n.args[1]);
    made++;
  }
  if (!made) return { code, info, names };
  const checked = infer(out, names, undefined, info.options);
  if (envSet("TERS_FLAT_MAPS_DEBUG")) console.error(`flat maps shared: ${made}${checked.errors.length > info.errors.length ? " (doesn't check, left)" : ""}`);
  return checked.errors.length <= info.errors.length ? { code: out, info: checked, names } : { code, info, names };
}
