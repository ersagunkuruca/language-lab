// A map over zipped lists, one walk over the lists it zips (I1251, GAPS
// round 28 D2): distances' `columns`,
//
//   map(zipped(top, zipped(above, drop(above, 1))), (t) => column(…))
//
// made a list of pairs for each `zipped`, then mapped the outer one: three
// lists a row, each read once. As a definition walking the lists side by
// side,
//
//   mapped zipped(ts, us, vs, f) = match ts
//     nil → nil
//     cons(t, tr) → match us
//       nil → nil
//       cons(u, ur) → match vs
//         nil → nil
//         cons(v, vr) → cons(f((t, (u, v))), mapped zipped(tr, ur, vr, f))
//
// it is a loop over the arrays' positions and no list of pairs (the pair
// given to f is taken apart where f is put in place); the map is as long
// as the shortest list, its items made front to back, as before.
// distances, 40 texts, one thread: JavaScript 3.6 s to 2.5 s. One
// definition for each shape of zipping. Only a zipping inside another:
// a map over one zipping of two arrays already reads both in place
// (scalar.ts zippedItems, C275; zipOnto, C403). The program is checked again;
// where it doesn't check it is left as it was. (Fusion: Wadler's
// deforestation, 1990; CREDITS.md.)

import type { Code, Id, Node } from "../../ters/src/model.ts";
import { freshId, isCall, copyNodes, idsOver, nodeEntries } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { PRELUDE_DEFS, originalOf } from "../../ters/src/lang/prelude-ids.ts";
import { CONS, NIL, PAIR_V } from "../../ters/src/lang/std.ts";
import { envSet } from "./zero-parts.ts";

const MAP = PRELUDE_DEFS["map"], ZIPPED = PRELUDE_DEFS["zipped"];

// How the lists are zipped: a list given as it is (its place among the
// lists), or a pair of two zippings.
type Shape = number | [Shape, Shape];
const shapeKey = (s: Shape): string => (typeof s === "number" ? "l" : `(${shapeKey(s[0])},${shapeKey(s[1])})`);

export function zippedMaps(code: Code, names: Names): { code: Code; names: Names; made: Id[] } {
  const target = (id: Id | undefined) => { const n = id ? code.nodes[id] : undefined; return n?.kind === "ref" ? originalOf(n.target) : null; };
  const zippedOf = (id: Id) => { const n = code.nodes[id]; return n && isCall(n) && n.args?.length === 2 && target(n.fn) === ZIPPED ? n.args : null; };
  // The shape of a zipping, the lists it zips added to `lists`.
  const shapeOf = (id: Id, lists: Id[]): Shape => { const z = zippedOf(id); if (!z) return lists.push(id) - 1; return [shapeOf(z[0], lists), shapeOf(z[1], lists)]; };
  const made: Id[] = [];
  let out: Code | null = null;
  const more: Names = {};
  const defs = new Map<string, Id>();
  // Most programs have none: known from their own nodes, the library's left
  // out as they are below.
  const mine = idsOver(code.nodes, LIBRARY.code.nodes);
  if (mine) {
    let some = false;
    for (const id of mine) { const n = code.nodes[id]; if (isCall(n) && n.args?.length === 2 && zippedOf(id)?.some((x) => zippedOf(x))) { some = true; break; } }
    if (!some) return { code, names, made };
  }
  for (const [id, n] of nodeEntries(code.nodes)) {
    if (!isCall(n) || !n.args || n.args.length !== 2 || LIBRARY.code.nodes[id] || target(n.fn) !== MAP) continue;
    // Only a zipping inside another: a map over one zipping of two arrays
    // already reads both in place (C275, C403).
    const z = zippedOf(n.args[0]);
    if (!z || !z.some((x) => zippedOf(x))) continue;
    out ??= { nodes: copyNodes(code.nodes), defs: [...code.defs] };
    const o = out;
    const add = (x: Omit<Node, "id">) => { const nid = freshId(); o.nodes[nid] = { id: nid, ...x } as Node; return nid; };
    const ref = (t: Id) => add({ kind: "ref", target: t } as Omit<Node, "id">);
    const binder = (name: string) => { const b = add({ kind: "binder" } as Omit<Node, "id">); more[b] = name; return b; };
    const lists: Id[] = [];
    const shape = shapeOf(n.args[0], lists);
    const key = shapeKey(shape);
    let def = defs.get(key);
    if (!def) {
      def = freshId();
      more[def] = `mapped zipped ${defs.size + 1}`;
      const ls = lists.map((_, j) => binder(`list${j + 1}`)), f = binder("f");
      const heads = lists.map((_, j) => binder(`item${j + 1}`)), rests = lists.map((_, j) => binder(`rest${j + 1}`));
      const pairOf = (s: Shape): Id => (typeof s === "number" ? ref(heads[s]) : add({ kind: "call", fn: ref(PAIR_V), args: [pairOf(s[0]), pairOf(s[1])] } as Omit<Node, "id">));
      const again = add({ kind: "call", fn: ref(def), args: [...rests.map(ref), ref(f)] } as Omit<Node, "id">);
      let body = add({ kind: "call", fn: ref(CONS), args: [add({ kind: "call", fn: ref(f), args: [pairOf(shape)] } as Omit<Node, "id">), again] } as Omit<Node, "id">);
      for (let j = lists.length - 1; j >= 0; j--) {
        const nil = add({ kind: "arm", variant: NIL, binds: [], results: [], body: ref(NIL) } as Omit<Node, "id">);
        const cons = add({ kind: "arm", variant: CONS, binds: [heads[j], rests[j]], results: [null, null], body } as Omit<Node, "id">);
        body = add({ kind: "match", scrutinee: ref(ls[j]), arms: [nil, cons], otherwise: null } as Omit<Node, "id">);
      }
      o.nodes[def] = { id: def, kind: "def", body: add({ kind: "lambda", params: [...ls, f], body } as Omit<Node, "id">) } as Node;
      o.defs.push(def);
      defs.set(key, def);
    }
    // The zippings themselves are gone: no part with two parents.
    const drop = (z: Id) => { const zs = zippedOf(z); if (!zs) return; const zn = o.nodes[z] as Extract<Node, { kind: "call" }>; delete o.nodes[zn.fn]; delete o.nodes[z]; zs.forEach(drop); };
    drop(n.args[0]);
    o.nodes[id] = { ...n, fn: ref(def), args: [...lists, n.args[1]] } as Node;
    made.push(id);
  }
  return out ? { code: out, names: { ...names, ...more }, made } : { code, names, made };
}

export function withZippedMaps(code: Code, info: Info, names: Names): { code: Code; info: Info; names: Names } {
  if (envSet("TERS_NO_ZIPPED_MAPS")) return { code, info, names };
  const r = zippedMaps(code, names);
  if (!r.made.length) return { code, info, names };
  const checked = infer(r.code, r.names, undefined, info.options);
  if (envSet("TERS_ZIPPED_DEBUG")) console.error(`zipped maps: ${r.made.length}${checked.errors.length > info.errors.length ? ` (doesn't check, left: ${checked.errors.slice(0, 2).map((e) => JSON.stringify(e).slice(0, 300)).join("; ")})` : ""}`);
  return checked.errors.length <= info.errors.length ? { code: r.code, info: checked, names: r.names } : { code, info, names };
}
