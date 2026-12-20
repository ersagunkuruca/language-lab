// Content hash of a definition, in the spirit of Unison
// (https://www.unison-lang.org/docs/the-big-idea/, by Paul Chiusano, Rúnar
// Bjarnason, Arya Irani and the Unison team). Ids and names are both left
// out: binders are numbered by position, refs to other defs are replaced by
// those defs' hashes. So two people who write the same function
// independently, with different ids and different names, get the same hash,
// and renaming anything never changes it.
//
// A hash is also the identity of published code (src/lang/modules.ts), so it
// must not depend on anything incidental:
//
//   - Mutually recursive definitions are hashed as one group, in an order
//     that comes from their content, never from which one was asked about
//     first. This is how Unison hashes cycles: each member is first hashed
//     with references inside the group left anonymous, the members are
//     sorted by that, and then the group is hashed with each such reference
//     numbered by its target's place in the sorted order. Members can tie
//     there and still differ (f calls itself and h, g calls itself and f:
//     alike until you follow the calls), so ties are broken by canonical
//     labelling (`groupOrder`), never by which member came first.
//   - The hash is SHA-256 (src/sha256.ts), cut to 130 bits: the size of a
//     fresh id, and far past where two different definitions could share one.

import type { Code, Id, Node, NodeOf } from "./model.ts";
import { conditionResults, isUse, isBound, bindsOf, useTarget } from "./model.ts";
import { ownerOfTypeParts } from "./model.ts";
import { base32, sha256 } from "./sha256.ts";

type Canon = unknown[];

export const digest = (x: unknown): string => base32(sha256(JSON.stringify(x)));

// Which recipe made a published id's hash (SHARING.md §3, L109). Today's,
// the one every id so far was made by, is written as nothing: `@` and 26
// base32 characters (0 to 9, a to v). A later recipe will be written as a
// letter outside that alphabet after the `@` (w, x, y, z), with a table
// from the old hashes to the new that `upgrade` reads, so an id always says
// how to check it, and a reader that doesn't know its recipe says so
// instead of calling the code changed. null: not a published id.
export const RECIPE = "";
export const recipeOf = (id: Id): string | null => {
  const m = /^@([w-z]?)[0-9a-v]{26}$/.exec(id);
  return m ? m[1] : null;
};

// The defs a def refers to directly: by ref, as a type, by running it
// backwards, or through one of a data type's cases and fields.
export function defDeps(code: Code, def: Id, owner = ownerOfTypeParts(code)): Id[] {
  const out = new Set<Id>();
  const d0 = code.nodes[def] as { body?: Id | null; way?: Id };
  const body = d0?.body;
  if (!body) return [];
  // The relation a direction is of, and the type whose operation a way
  // gives, are hashed into it (L178a).
  for (let t of [d0.way]) {
    if (t && owner.has(t)) t = owner.get(t)!;
    if (t && t !== def && code.nodes[t]?.kind === "def") out.add(t);
  }
  const todo: Id[] = [body];
  while (todo.length) {
    const n = code.nodes[todo.pop()!];
    if (!n) continue;
    // A function type's effects are references too.
    for (let t of [target(n), ...(n.kind === "tfun" ? n.effects ?? [] : []), ...(n.kind === "typedef" ? n.row ?? [] : [])]) {
      if (t && owner.has(t)) t = owner.get(t)!;
      if (t && code.nodes[t]?.kind === "def") out.add(t);
    }
    for (const c of kids(n)) todo.push(c);
  }
  return [...out];
}

const target = (n: Node): Id | null =>
  n.kind === "ref" || n.kind === "tref" ? n.target : n.kind === "arm" ? n.variant : null;

export function kids(n: Node): Id[] {
  switch (n.kind) {
    case "call":
      if (isUse(n)) return [n.fn, ...Object.values(n.given), ...(isBound(n) ? [...Object.values(n.binds), n.body] : [])];
      return [n.fn, ...n.args];
    case "lambda": return [...n.params, n.body];
    case "typedef": return [...n.params, ...n.variants];
    case "variant": return [...(n.params ?? []), ...(n.has ?? []), ...n.fields, ...(n.returns ? [n.returns] : [])];
    case "field": return [n.type];
    case "tref": return n.args;
    case "tfun": return [...n.params, n.result];
    case "match": return [n.scrutinee, ...n.arms, ...(n.otherwise ? [n.otherwise] : [])];
    case "fold": return [n.scrutinee, ...n.arms];
    case "arm": return [...(n.value ? [n.value] : []), ...n.binds, ...n.results.filter((r): r is Id => r !== null), n.body];
    default: return [];
  }
}

// Strongly connected components of the defs reachable from `roots`,
// dependencies first (Tarjan's algorithm, iteratively).
export function defGroups(code: Code, roots: Id[], owner = ownerOfTypeParts(code)): Id[][] {
  const index = new Map<Id, number>(), low = new Map<Id, number>();
  const stack: Id[] = [], on = new Set<Id>(), out: Id[][] = [];
  const deps = new Map<Id, Id[]>();
  const depsOf = (d: Id) => deps.get(d) ?? (deps.set(d, defDeps(code, d, owner)), deps.get(d)!);
  for (const root of roots) {
    if (index.has(root)) continue;
    const frames: { d: Id; i: number }[] = [{ d: root, i: 0 }];
    index.set(root, index.size); low.set(root, index.get(root)!); stack.push(root); on.add(root);
    while (frames.length) {
      const f = frames.at(-1)!;
      const ds = depsOf(f.d);
      if (f.i < ds.length) {
        const w = ds[f.i++];
        if (!index.has(w)) {
          index.set(w, index.size); low.set(w, index.get(w)!); stack.push(w); on.add(w);
          frames.push({ d: w, i: 0 });
        } else if (on.has(w)) low.set(f.d, Math.min(low.get(f.d)!, index.get(w)!));
        continue;
      }
      frames.pop();
      if (frames.length) low.set(frames.at(-1)!.d, Math.min(low.get(frames.at(-1)!.d)!, low.get(f.d)!));
      if (low.get(f.d) === index.get(f.d)) {
        const group: Id[] = [];
        let w: Id;
        do { w = stack.pop()!; on.delete(w); group.push(w); } while (w !== f.d);
        out.push(group.reverse());
      }
    }
  }
  return out;
}

// The hash of every def reachable from `roots`. `memo` carries hashes
// between calls on the same code.
// `commutes`: builtin ops whose two operands are sorted (modules.ts
// orderFreeHash); left out, every hash is the exact one.
export function hashes(code: Code, roots: Id[], memo = new Map<Id, string>(), commutes?: ReadonlySet<string>): Map<Id, string> {
  const owner = ownerOfTypeParts(code);
  for (const group of defGroups(code, roots.filter((r) => !memo.has(r)), owner)) {
    if (group.every((d) => memo.has(d))) continue;
    const { order, at } = groupOrder(group, (d, refs) => canon(code, d, refs, memo, owner, commutes));
    const place = new Map(order.map((d, i) => [d, i as unknown]));
    const groupHash = digest(["group", order.map((d) => canon(code, d, place, memo, owner, commutes))]);
    for (const d of group) memo.set(d, group.length === 1 ? groupHash : digest(["member", groupHash, at.get(d)!]));
  }
  return memo;
}

// The order a recursive group is hashed in, from its content alone, and the
// place each member's hash is numbered by. `form(d, refs)` is d's canonical
// form with each reference to a member written as ["rec", refs.get(member)].
//
// First, as Unison does, members are sorted by their form with those
// references anonymous. Where that leaves no ties, that is the order, so
// every hash made before ties were handled is unchanged. Where members tie,
// the tie is broken the way nauty labels a graph canonically (Brendan
// McKay, "Practical graph isomorphism", 1981; McKay and Piperno 2014):
// - refinement: each member's colour becomes its form with references
//   written as their target's cell, and cells split by colour until none
//   splits (colour refinement, Weisfeiler and Leman 1968);
// - individualisation: if a cell still holds several members, each in turn
//   is put in a cell of its own ahead of the rest, refined again, and so on
//   until every member has its own place; the order whose whole group form
//   is least wins.
// Members still tied after that are alike in every way (swapping them maps
// the group onto itself), so they mean the same thing and are numbered by
// the same place: the least place either takes in a winning order. They
// then get one hash, as two equal definitions written apart do.
// Every order is tried with no pruning: groups are a few members, and ties
// that survive refinement are rarer still.
function groupOrder(group: Id[], form: (d: Id, refs: Map<Id, unknown>) => Canon): { order: Id[]; at: Map<Id, number> } {
  const anon = new Map<Id, unknown>(group.map((d) => [d, null]));
  const key0 = new Map(group.map((d) => [d, digest(form(d, anon))]));
  const byKey = (k: Map<Id, string>) => (a: Id, b: Id) => (k.get(a)! < k.get(b)! ? -1 : k.get(a)! > k.get(b)! ? 1 : 0);
  const first = [...group].sort(byKey(key0));
  const cells: Id[][] = [];
  for (const d of first) {
    const last = cells.at(-1);
    if (last && key0.get(last[0]) === key0.get(d)) last.push(d); else cells.push([d]);
  }
  if (cells.length === group.length) return { order: first, at: new Map(first.map((d, i) => [d, i])) };
  // Split cells by each member's form with references as their target's
  // cell, until no cell splits. Cells keep their order; parts of a split
  // cell are ordered by colour.
  const refine = (cells: Id[][]): Id[][] => {
    for (;;) {
      const cellOf = new Map<Id, unknown>();
      cells.forEach((c, i) => c.forEach((d) => cellOf.set(d, ["cell", i])));
      const colour = new Map(group.map((d) => [d, digest(form(d, cellOf))]));
      const next: Id[][] = [];
      for (const c of cells) {
        const parts = new Map<string, Id[]>();
        for (const d of c) parts.set(colour.get(d)!, [...(parts.get(colour.get(d)!) ?? []), d]);
        next.push(...[...parts.keys()].sort().map((k) => parts.get(k)!));
      }
      if (next.length === cells.length) return cells;
      cells = next;
    }
  };
  let best: { key: string; orders: Id[][] } | null = null;
  const search = (cells: Id[][]) => {
    cells = refine(cells);
    const i = cells.findIndex((c) => c.length > 1);
    if (i < 0) {
      const order = cells.flat();
      const place = new Map(order.map((d, j) => [d, j as unknown]));
      const key = JSON.stringify(order.map((d) => form(d, place)));
      if (!best || key < best.key) best = { key, orders: [order] };
      else if (key === best.key) best.orders.push(order);
      return;
    }
    for (const d of cells[i]) search([...cells.slice(0, i), [d], cells[i].filter((e) => e !== d), ...cells.slice(i + 1)]);
  };
  search(cells);
  const { orders } = best!;
  const at = new Map<Id, number>();
  for (const o of orders) o.forEach((d, j) => at.set(d, Math.min(at.get(d) ?? j, j)));
  return { order: orders[0], at };
}

export function hashDef(code: Code, defId: Id, memo?: Map<Id, string>): string {
  if (code.nodes[defId]?.kind !== "def") throw new Error(`${defId} is not a def`);
  return hashes(code, [defId], memo).get(defId)!;
}

// The canonical form of one def. `group` gives the place of each def in the
// group being hashed (null: anonymous); every other def is already in memo.
function canon(code: Code, defId: Id, group: Map<Id, unknown>, memo: Map<Id, string>, owner: Map<Id, Id>, commutes?: ReadonlySet<string>): Canon {
  const def = code.nodes[defId] as { body: Id | null };
  const binders = new Map<Id, number>();
  const defRef = (id: Id): Canon => {
    if (group.has(id)) return ["rec", group.get(id)];
    const d = code.nodes[id];
    if (d?.kind === "builtin") return ["builtin", d.op];
    if (d?.kind !== "def") return ["extern", id];
    return ["def", memo.get(id)];
  };
  // A variant or field is identified by its type's hash and its position.
  const part = (id: Id): Canon => {
    const d = owner.get(id);
    if (!d) return ["extern", id];
    const td = code.nodes[(code.nodes[d] as { body: Id }).body];
    if (td.kind !== "typedef") return ["extern", id];
    for (const [vi, v] of td.variants.entries()) {
      if (v === id) return [defRef(d), vi];
      const fi = (code.nodes[v] as { fields: Id[] }).fields.indexOf(id);
      if (fi >= 0) return [defRef(d), vi, fi];
    }
    return ["extern", id];
  };
  // A field's place in its type, case then field: what `same` points at.
  const samePlace = (id: Id): unknown[] => {
    const d = owner.get(id), td = d ? code.nodes[(code.nodes[d] as { body: Id }).body] : undefined;
    if (td?.kind === "typedef") for (const [vi, v] of td.variants.entries()) {
      const fi = (code.nodes[v] as { fields: Id[] }).fields.indexOf(id);
      if (fi >= 0) return [vi, fi];
    }
    return [["extern", id]];
  };
  const go = (id: Id): Canon => {
    const n = code.nodes[id];
    switch (n.kind) {
      // Its digits as written, where they were kept (L299f): after the
      // rest, so every literal without them hashes as it did.
      case "lit": { const k = n.of ? ["lit", n.value, n.of] : n.unit ? ["lit", n.value, unitKey(n.unit)] : ["lit", n.value]; return n.digits === undefined ? k : [...k, "digits", n.digits]; }
      case "hole": return ["hole"];
      case "binder": binders.set(id, binders.size); return n.unit ? ["bind", unitKey(n.unit)] : ["bind"];
      case "ref": {
        const t = code.nodes[n.target];
        if (t?.kind === "binder") {
          if (!binders.has(n.target)) throw new Error(`ref to out-of-scope binder ${n.target}`);
          return ["var", binders.get(n.target)];
        }
        if (t?.kind === "variant" || t?.kind === "field") return [t.kind, part(n.target)];
        return defRef(n.target);
      }
      case "call": {
        if (isUse(n)) {
          const t = code.nodes[useTarget(code.nodes, n)];
          const body = t?.kind === "def" && t.body ? code.nodes[t.body] : null;
          const params = body && body.kind === "lambda" ? body.params : [];
          const key = (k: string) => (params.includes(k) ? `p${params.indexOf(k)}` : k);
          const sorted = (r: Record<string, Id>) => Object.entries(r).map(([k, e]) => [key(k), e] as const).sort(([a], [b]) => (a < b ? -1 : 1));
          // Evaluated in canonical order, so binders are numbered the same
          // whatever order the record's keys were written in.
          const given = sorted(n.given).map(([k, e]) => [k, go(e)]);
          const binds = sorted(bindsOf(n)).map(([k, e]) => [k, go(e)]);
          // The same form as when a use was its own kind, so no hash changed.
          // A use with no body (L211b) gives its ports as one value: no body to hash.
          return ["solve", defRef(useTarget(code.nodes, n)), given, binds, isBound(n) ? go(n.body) : null];
        }
        const f = go(n.fn), args = n.args.map(go);
        // Operands of a commutative op sorted by their own form (PORTS
        // §7 part 2): `x·x + y·y` and `y·y + x·x` come out the same.
        if (commutes && args.length === 2 && f[0] === "builtin" && commutes.has(f[1] as string)) {
          const keyed = args.map((a) => [JSON.stringify(a), a] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
          return ["call", f, ...keyed.map(([, a]) => a)];
        }
        return ["call", f, ...args];
      }
      case "lambda": {
        // A relation written where it is used (L225e) says which of its
        // inputs are its results, by place, as a definition's marks do for
        // its own body; only then, so every other hash stays.
        const rel = id !== def.body && n.results?.length && n.results.every((r) => n.params.includes(r));
        return rel ? ["lam", n.params.map(go), go(n.body), ["results", n.results!.map((r) => n.params.indexOf(r))]] : ["lam", n.params.map(go), go(n.body)];
      }
      // `unique`: a type that has the same shape as another but isn't it
      // (Dual and Complex are both two Float64s) says so, or the two would
      // be one type by their hashes. Only written when present, so every
      // hash from before stays.
      case "typedef": {
        if (n.row) return ["row", n.row.map(defRef)];
        // An effect and an interface aren't a data type of the same shape
        // (L178a): said only when so, so a data type's hash stays. Nor is
        // an effect whose operations are pure (L69d) one that isn't.
        const marks = [...(n.unique ? [["unique", n.unique]] : []), ...(n.effect ? [["effect"]] : []), ...(n.interface ? [["interface"]] : []), ...(n.pure ? [["pure"]] : [])];
        return ["type", n.params.map(go), n.variants.map(go), ...marks];
      }
      // An operation's own type variables, only when it has some, so every
      // hash from before stays.
      case "variant": {
        // An operation's result type, and whether it is answered later or
        // private, are its meaning too (L178a); only when present.
        // What a packing case's own variables have (L256), too.
        const marks = [...(n.returns ? [["returns", go(n.returns)]] : []), ...(n.later ? [["later"]] : []), ...(n.private ? [["private"]] : []), ...(n.has?.length ? [["has", n.has.map(go)]] : [])];
        return n.params?.length ? ["variant", ["own", n.params.map(go)], n.fields.map(go), ...marks] : ["variant", n.fields.map(go), ...marks];
      }
      // A shared field (L168) says which case's field it is, by position;
      // only when present, so every hash from before stays.
      // How many ports it names says how many results it gives (L128d3).
      // How many ports its type names stays with the field, as it was
      // before the names moved to the type (L182c3): the same hashes.
      case "field": { const ports = (code.nodes[n.type] as { ports?: string[] } | undefined)?.ports; return [...(n.same ? ["field", go(n.type), ["same", ...samePlace(n.same)]] : ["field", go(n.type)]), ...(ports ? [["ports", ports.length]] : [])]; }
      case "tref": {
        const head = binders.has(n.target) ? ["var", binders.get(n.target)] : defRef(n.target);
        return n.unit ? ["tref", head, ...n.args.map(go), ["unit", unitKey(n.unit)]] : ["tref", head, ...n.args.map(go)];
      }
      // A row variable among the effects (a type's own `e`, L421's Steps
      // of Send) by its place, as a ref to a binder is; every other hash
      // stays.
      case "tfun": return n.effects?.length ? ["tfun", n.params.map(go), go(n.result), n.effects.map((e) => (binders.has(e) ? ["var", binders.get(e)] : defRef(e)))] : ["tfun", n.params.map(go), go(n.result)];
      case "match": return ["match", go(n.scrutinee), n.arms.map(go), n.otherwise ? go(n.otherwise) : null];
      case "fold": return ["fold", go(n.scrutinee), n.arms.map(go)];
      // An arm on a literal (L164c) is its value, not its node's id (L178a).
      case "arm": return ["arm", n.value ? ["value", go(n.value)] : part(n.variant), n.binds.map(go), n.results.map((r) => (r ? go(r) : null)), go(n.body)];
      default: throw new Error(`unexpected ${n.kind}`);
    }
  };
  // An extern has no content to hash, so its identity is its id.
  if (def.body === null) return ["extern", defId];
  const body = go(def.body);
  // What the definition says about itself besides its body (L178a): its
  // results (by place among its inputs), the relation it is a direction
  // of, the operation it is a way of and that way's cost. Only when
  // present, so every other hash stays.
  const d = code.nodes[defId] as NodeOf<"def">, lam = code.nodes[def.body], rs = conditionResults(code.nodes, defId);
  const marks = [
    ...(rs ? [["results", rs.map((r) => (lam?.kind === "lambda" ? lam.params.indexOf(r) : -1))]] : []),
    // A way of a relation is a direction of it, hashed as it was (L182c2).
    ...(d.way ? [code.nodes[d.way]?.kind === "def" ? ["direction", defRef(d.way)] : ["way", part(d.way)]] : []),
    ...(d.cost !== undefined ? [["cost", d.cost]] : []),
  ];
  return marks.length ? ["def", body, ...marks] : body;
}

// Units are part of the meaning: a length and a time with the same number are
// different values. Sorted so key order doesn't matter.
const unitKey = (u: Record<string, number | undefined>) => Object.entries(u).filter(([, e]) => e).sort(([a], [b]) => (a < b ? -1 : 1));
