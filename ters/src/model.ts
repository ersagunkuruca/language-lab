// The semantic core. A program is a flat map of nodes keyed by opaque IDs.
// Nothing in here knows about names, glyphs, comments, layout or text.

import type { Unit } from "./units.ts";
import { keptMap } from "./kept.ts";

export type Id = string;

export type Node =
  // A number may carry a unit (9.81 m/s²); without one it is a plain number.
  // `of` names the literal's type when it isn't the usual one for its value
  // (Float64 for a number, Text for a string): an Int is `of: "type.int"`,
  // with its digits in a string when they don't fit a safe integer.
  // `digits`: a plain number as it was written, kept only when a Float64
  // doesn't hold it exactly as written (123456789.123456789, L299f): where
  // its type is exact (an Int, a fraction) the number is those digits, and
  // `value` is the nearest Float64 for where it isn't.
  | { id: Id; kind: "lit"; value: number | string; unit?: Unit; of?: Id; digits?: string }
  // A binder is the identity of a variable. It has no name; names live in the
  // presentation layer, keyed by this id. A unit, if given, is its type.
  | { id: Id; kind: "binder"; unit?: Unit }
  // A reference points at a binder, a def or a builtin by id. Never by name.
  | { id: Id; kind: "ref"; target: Id }
  // A call (L130d): `fn` is any expression, a def or field by a ref to it.
  // With `args` it gives every input by position. With `given` it is a use
  // of a relation in one direction (src/lang/solve.ts): `given` ports get
  // their values from expressions, and the ports not given are its value,
  // their tuple or the one, Choice when not unique (L211). Read the two
  // through isCall/Call and isUse/Use.
  | { id: Id; kind: "call"; fn: Id; args: Id[]; given?: undefined; binds?: undefined; body?: undefined }
  | { id: Id; kind: "call"; fn: Id; args?: undefined; given: Record<string, Id>; binds?: undefined; body?: undefined }
  // A use with the ports it solves for bound to binders in scope in `body`
  // (Bound below): only for the passes that read ports.ts `filled`, and a
  // use whose ports aren't known yet (dsl.ts).
  | { id: Id; kind: "call"; fn: Id; args?: undefined; given: Record<string, Id>; binds: Record<string, Id>; body: Id }
  // `results`: binders naming the function's result ports, when it gives
  // several (PORTS-2026-11-01.md, L128b): its body gives a tuple of that
  // many, and each binder names one part. Names only: nothing refers to
  // them, a use reads a part by position.
  | { id: Id; kind: "lambda"; params: Id[]; body: Id; results?: Id[] }
  // A top-level definition. body === null declares an extern (an opaque value
  // or function we can talk about but not look inside).
  // `way`: this definition is one way to compute that interface field
  // (WAYS.md), used for an implementation that leaves it `by its ways`.
  // `results`: the parameters it gives, in order, when given the others
  // (RESULTS.md): a predicate read as a function with several results.
  // `cost`: a way's own declared cost (WAYS.md "Costs"), 1 when not given.
  // A `way` naming a definition with results rather than a field is a
  // direction of that relation (POLAR.md, WAYS.md "A direction is a way of
  // its relation", L182c2): the same ports in the same order, so a solve of
  // it given this one's inputs is a solve of this one.
  | { id: Id; kind: "def"; body: Id | null; way?: Id; cost?: number }
  | { id: Id; kind: "builtin"; op: string }
  // A hole: an expression not written yet. Programs with holes still render,
  // hash and can be edited; they just can't be evaluated through the hole.
  | { id: Id; kind: "hole" }
  // Data types (src/lang/). A typedef is a def body: a sum of variants, each a
  // product of fields. Variant and field ids are the tags and labels, so a
  // ref to a variant is its constructor and a ref to the field of a
  // one-variant type is its projection. Names are presentation, as always.
  //
  // An effect is declared the same way (LANGUAGE.md, "Effects you define"):
  // a typedef with `effect: true`, whose variants are its operations and
  // whose fields are what each operation is given. Calling an operation
  // performs it; `returns` is the type a handler answers it with, and an
  // operation without one never returns (it ends the handled computation).
  // `later`: the handler may answer it later, at most once; its case is
  // given the rest of the computation as a function (ANSWERED-LATER.md).
  // `private`: a constructor only the library that keeps its type's rule
  // may call (a set sorted with no item twice, a fraction in lowest
  // terms); everyone else builds one with the library's functions. Taking
  // a value apart with a match is open to all (LANGUAGE.md "Private
  // constructors"; OCaml's private types are the prior art).
  //
  // An interface is declared the same way too (INTERFACES.md): a typedef
  // with `interface: true`, one type parameter and one case, a record of
  // functions whose fields are its operations. A ref to one of its fields
  // is that operation, at whatever type the use needs; an implementation
  // is an ordinary definition of the record at one type, and the checker
  // and arith.ts resolve each use to it before anything runs.
  //
  // `unique`: a name that keeps the type apart from another of the same
  // shape when they are hashed (src/hash.ts); Unison's `unique type`.
  //
  // `row` (HOSTS.md, L58): a named row, no variants, standing for these
  // effects wherever a function type lists it (`() -[View]-> Text`).
  | { id: Id; kind: "typedef"; params: Id[]; variants: Id[]; effect?: true; interface?: true; unique?: string; row?: Id[]; pure?: true }
  // An operation's own type variables (BACKLOG L71a, ANSWERED-LATER.md):
  // binders its fields and result may name besides its effect's, fresh at
  // each call and rigid in the case that handles it. `await(ticket: Ticket
  // a) → a` has its own a.
  // A data type's case may have its own type variables too, each with the
  // interfaces it has (`has`, each the type `Appliance a`): the case packs
  // a value of any type with them, and the data type then has them itself
  // (L256, INTERFACES.md step 6): `device(it: a) where a has Appliance`.
  | { id: Id; kind: "variant"; fields: Id[]; returns?: Id; later?: true; private?: true; params?: Id[]; has?: Id[] }
  // An interface's field with results (POLAR.md, L128d3) is typed as a
  // function whose ports are named (`tfun.ports`, below).
  // `same`: another case's field of the same type that this one is (L168,
  // SHARED-FIELDS-2026-11-02.md), so `x.to` reads it on every case that
  // has it. It names the first case's field, which names none.
  | { id: Id; kind: "field"; type: Id; same?: Id }
  // Type expressions, used for fields. target is a typedef's def, a builtin
  // type (type.number, type.string) or one of the typedef's param binders.
  // `unit`: a number's unit, written in the type (`Float64 m/s`, L252).
  | { id: Id; kind: "tref"; target: Id; args: Id[]; unit?: Unit }
  // A function type. `effects` (effect defs or the builtin effects) is its
  // row, closed: a function type with none listed is pure. `ports` names
  // its inputs, then the parts of its result (L182c3): an interface's
  // field with results, `polar : (length, angle) → x, y`, whose directions
  // are paired by these names (directions.ts).
  | { id: Id; kind: "tfun"; params: Id[]; result: Id; effects?: Id[]; ports?: string[] }
  // Case analysis. There is one arm per variant (the editor makes them from
  // the type), or arms for some and `otherwise` for the rest, so a missing
  // case can't be written down.
  // `name` (a handler's, L213b, RESOURCES-2026-11-03.md §2): a binder in
  // scope in the scrutinee, given as the first input of one of the effect's
  // operations to have this handler answer it, when two of the same effect
  // are open. It is not a value: an operation's first input is the one
  // place it may go.
  | { id: Id; kind: "match"; scrutinee: Id; arms: Id[]; otherwise: Id | null; name?: Id }
  // Structural recursion: like match, but each recursive field also gets the
  // already-folded result (a paramorphism). Always terminates.
  | { id: Id; kind: "fold"; scrutinee: Id; arms: Id[] }
  // binds: one binder per field. results (fold only): a binder for each
  // recursive field's folded value, null for the others.
  // An arm names the case it handles (`variant`), or, in a match on plain
  // values (L164c), the value: `value` is its own literal child, and
  // `variant` is the same id, with nothing bound.
  | { id: Id; kind: "arm"; variant: Id; value?: Id; binds: Id[]; results: (Id | null)[]; body: Id };

export type Kind = Node["kind"];
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NodeData = DistOmit<Node, "id">;
export type NodeOf<K extends Kind> = Extract<Node, { kind: K }>;

// A use of a relation in one direction: a call with some ports given by
// name, the rest bound for its body (PORTS-2026-11-01.md "The merge, step
// by step", L130).
export type Use = Extract<NodeOf<"call">, { given: Record<string, Id> }>;
// A use's binds and body (L211b): a use may come without them, giving its
// produced ports as one value. A load keeps it so (L211h): each engine takes
// it as it is, and the passes that work on binders read the copy ports.ts
// `filled` makes, with each port bound and given back.
// A use with its ports bound and a body (L211l): what ports.ts `filled`
// makes for the passes whose slots are binders, and what a use whose ports
// aren't known yet keeps (dsl.ts). A reader that takes either asks
// isBound, so the model's use can drop the two fields (L211 l3).
export type Bound = Extract<Use, { body: Id }>;
export const isBound = (n: Node | undefined | null): n is Bound => isUse(n) && n.body !== undefined;
export const bindsOf = (n: Use): Record<string, Id> => (isBound(n) ? n.binds : {});
export function bodyOf(n: Use): Id {
  if (n.body === undefined) throw new Error(`a use whose ports aren't known gives its ports as one value (${n.id})`);
  return n.body;
}
// A use's given expressions and its body when it has one, as a pass that
// walks every expression reads them (L211d).
export const useKids = (n: Use): Id[] => (isBound(n) ? [...Object.values(n.given), n.body] : Object.values(n.given));
// A function's ports (BACKLOG L225): its inputs and its results, in order,
// read the same way whichever form it is written in. A definition with
// results is a condition over all its parameters, some of them results
// (RESULTS.md, `condition`); a lambda with results gives them, its body a
// tuple of them in order (L128b). Every reader of either goes through this,
// so the two forms can become one stored form without the readers changing.
//
// Stored one way since L225d: a lambda's `results`. Results that are among
// its parameters make the body a condition over all of them; results that
// aren't are what the body gives.
export interface Ports { inputs: Id[]; results: Id[]; condition: boolean }
export function portsOf(nodes: Record<Id, Node>, id: Id): Ports | null {
  const n = nodes[id];
  const lam = n?.kind === "def" ? (n.body === null ? undefined : nodes[n.body]) : n;
  if (lam?.kind !== "lambda" || !lam.results?.length) return null;
  const rs = lam.results;
  return rs.every((r) => lam.params.includes(r)) ? { inputs: lam.params.filter((p) => !rs.includes(p)), results: rs, condition: true } : { inputs: lam.params, results: rs, condition: false };
}
// A definition's results when its body is a condition over its ports
// (RESULTS.md): polar's x and y. undefined for any other definition.
export const conditionResults = (nodes: Record<Id, Node>, id: Id): Id[] | undefined => { const p = portsOf(nodes, id); return p?.condition ? p.results : undefined; };
export const isUse = (n: Node | undefined | null): n is Use => n?.kind === "call" && n.given !== undefined;
export const useOf = (n: Node | undefined | null): Use | null => (isUse(n) ? n : null);
// A call that gives every input by position.
export type Call = Extract<NodeOf<"call">, { args: Id[] }>;
export const isCall = (n: Node | undefined | null): n is Call => n?.kind === "call" && n.given === undefined;
// The relation a use runs: a definition, a field or a builtin, which its
// `fn` refers to.
export const useTarget = (nodes: Record<Id, Node>, u: Use): Id => {
  const f = nodes[u.fn];
  return f?.kind === "ref" ? f.target : u.fn;
};
// An interface's field with results (POLAR.md, L97c): a field whose type
// is a function and whose ports are named, its inputs first and then its
// results (L128d3). Which positions are its inputs and which its results;
// null for any other field.
export const fieldPorts = (nodes: Record<Id, Node>, f: NodeOf<"field">): { ins: number[]; outs: number[] } | null => {
  const t = nodes[f.type];
  if (t?.kind !== "tfun" || !t.ports || t.ports.length <= t.params.length) return null;
  const at = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  return { ins: at(0, t.params.length), outs: at(t.params.length, t.ports.length) };
};
// A field's port names: its function type's (L182c3).
export const portNames = (nodes: Record<Id, Node>, f: NodeOf<"field">): string[] | undefined => {
  const t = nodes[f.type];
  return t?.kind === "tfun" ? t.ports : undefined;
};
// The relation a definition is a direction of (a way whose target is a
// definition), or the field it is a way of (any other target).
export const directionOf = (nodes: Record<Id, Node>, d: Id): Id | undefined => {
  const n = nodes[d];
  return n?.kind === "def" && n.way && nodes[n.way]?.kind === "def" ? n.way : undefined;
};
export const fieldWayOf = (nodes: Record<Id, Node>, d: Id): Id | undefined => {
  const n = nodes[d];
  return n?.kind === "def" && n.way && nodes[n.way]?.kind !== "def" ? n.way : undefined;
};
// The shape of a saved program's nodes. A file saved at another (before
// L184's steps were retired, 2026-11-24) is refused (files.ts fromFile):
// every saved program in the repositories was brought to this one, and a
// change of shape from here rewrites them rather than adding a step.
export const SHAPE = 7;

// What gets stored on disk as code.json. `defs` is the list of top-level
// definitions; there are no modules, imports or files, just reachable defs.
export interface Code {
  nodes: Record<Id, Node>;
  defs: Id[];
}

// A version of a program's nodes may sit over another's (the library's,
// the compiler redesign's program index): its prototype is the nodes under
// it, and its own properties are only the nodes it adds or changes, so a
// pass that changes a few copies those, not the ~50,000. Read a node as
// always (`nodes[id]`, `id in nodes`); list them, count them and copy them
// only with these, which see the nodes under too, in the order a merge of
// the two gives (the nodes under first, then those added). A node taken
// out of the nodes under is its own property, undefined.
// TERS_CHECK_NODES=1 (tests): each version over another is a proxy that
// refuses to be listed but through these, so a pass still spreading or
// listing a program's nodes as an object (and so missing the nodes under)
// fails where it does it.
const checkNodes = typeof process !== "undefined" && !!process.env?.TERS_CHECK_NODES;
const unchecked = new WeakMap<object, Record<Id, Node>>();
const rawNodes = (nodes: Record<Id, Node>): Record<Id, Node> => unchecked.get(nodes) ?? nodes;
const checked = (nodes: Record<Id, Node>): Record<Id, Node> => {
  if (!checkNodes) return nodes;
  const p = new Proxy(nodes, { ownKeys() { throw new Error("a program's nodes listed as an object: use model.ts nodeIds, copyNodes or withNodes"); } });
  unchecked.set(p, nodes);
  return p;
};
// Nodes over `under`: those of `mine` that aren't the same node there.
export function nodesOver(under: Record<Id, Node>, mine: Record<Id, Node>): Record<Id, Node> {
  const out: Record<Id, Node> = Object.create(under);
  for (const id of nodeIds(mine)) { const n = mine[id]; if (under[id] !== n) out[id] = n; }
  return checked(out);
}
export const nodesUnder = (nodes: Record<Id, Node>): Record<Id, Node> | undefined => {
  const p = Object.getPrototypeOf(nodes);
  return p === Object.prototype || p === null || askers.has(p) ? undefined : p;
};
// A program cut out of a larger one, `of`: `ids` of its nodes, and
// `missed` told each id asked for that `of` has and they hadn't (a step may
// look for a definition nothing refers to, and do otherwise when it isn't
// there). Its own nodes are read as any object's; only what they lack
// reaches the asker, which gives `of`'s node: what was made is to be made
// again with it in, and meets the rest it lacks on the way.
const askers = new WeakSet<object>();
export function nodesCutFrom(of: Record<Id, Node>, ids: Iterable<Id>, missed: (id: Id) => void): Record<Id, Node> {
  const had = new Set<Id>();
  const miss = (id: string | symbol): Node | undefined => { const n = typeof id === "string" && !had.has(id) ? of[id] : undefined; if (n) missed(n.id); return n; };
  const asker = new Proxy(Object.create(null) as object, { get: (_, id) => miss(id), has: (_, id) => miss(id) !== undefined });
  askers.add(asker);
  const out: Record<Id, Node> = Object.create(asker);
  for (const id of ids) { had.add(id); out[id] = of[id]; }
  return out;
}
// A version over another may list some of its own nodes before those
// under it (a merge of a module's nodes and then a program's: library-reps
// withTrees): those, in order.
const firstIds = new WeakMap<object, Id[]>();
// The ids of nodes others sit over, listed once: nodes under others are
// never changed (a change is made in a version over them).
const underKept = new WeakMap<object, { ids: Id[]; values: Node[]; at: Map<Id, number> }>();
const underOf = (under: Record<Id, Node>) => {
  let u = underKept.get(under);
  if (!u) {
    const ids = nodeIds(under), values = ids.map((id) => under[id]), at = new Map<Id, number>();
    ids.forEach((id, i) => at.set(id, i));
    underKept.set(under, (u = { ids, values, at }));
  }
  return u;
};
const underIds = (under: Record<Id, Node>): Id[] => underOf(under).ids;
// A version over another, read as the merge it stands for: the ids it
// lists first, the positions under it it changes (a node, or undefined
// for one taken out), and the ids it adds after. Read from its own ids
// only; the nodes under are listed once (underOf).
function overParts(nodes: Record<Id, Node>, under: Record<Id, Node>) {
  const raw = rawNodes(nodes), first = firstIds.get(raw), u = underOf(under);
  if (checkNodes && ((!nodesUnder(under) && Object.keys(under).length !== u.ids.length) || u.ids.some((id, i) => under[id] !== u.values[i]))) throw new Error("nodes others sit over changed: copy them (model.ts copyNodes) before changing them");
  const changed: [number, Node | undefined][] = [], added: Id[] = [];
  const before = first && new Set(first);
  for (const id of Object.keys(raw)) {
    const i = u.at.get(id);
    if (i !== undefined) { if (raw[id] !== u.values[i]) changed.push([i, raw[id]]); }
    else if (!before?.has(id) && raw[id] !== undefined) added.push(id);
  }
  return { raw, first: first?.filter((id) => raw[id] !== undefined), u, changed, added };
}
export function nodeIds(nodes: Record<Id, Node>): Id[] {
  const under = nodesUnder(nodes);
  if (!under) return Object.keys(nodes);
  const { first, u, changed, added } = overParts(nodes, under);
  let ids = u.ids;
  if (changed.some((c) => c[1] === undefined)) { const out = new Set(changed.filter((c) => c[1] === undefined).map((c) => c[0])); ids = ids.filter((_, i) => !out.has(i)); }
  return first?.length ? [...first, ...ids, ...added] : added.length ? ids.concat(added) : ids.slice();
}
// Whether every node of `lib` is in `nodes` as it is there (a program
// on the library): read from the own nodes of each version over it, when
// `nodes` sits over it; else walked, its ids listed once when it is plain
// (the library's never change).
export function holdsAll(nodes: Record<Id, Node>, lib: Record<Id, Node>): boolean {
  let over: Record<Id, Node> | undefined = nodes, last = nodes;
  while (over && over !== lib) { last = over; over = nodesUnder(over); }
  // (A program cut out of a larger one, nodesCutFrom, is a definition and
  // what it reaches, not on a library: asked for each of `lib`'s nodes, it
  // would be made again with them all.)
  if (!over && askers.has(Object.getPrototypeOf(last))) return false;
  if (over) {
    for (let v = nodes; v !== lib; v = nodesUnder(v)!) for (const id of Object.keys(rawNodes(v))) if (lib[id] !== undefined && nodes[id] !== lib[id]) return false;
    return true;
  }
  for (const id of nodesUnder(lib) ? nodeIds(lib) : underOf(lib).ids) if (nodes[id] !== lib[id]) return false;
  return true;
}
// The ids that may differ from `lib` in `nodes` when `nodes` sits over it
// (the own ids of each version down to it), or undefined when it doesn't.
export function idsOver(nodes: Record<Id, Node>, lib: Record<Id, Node>): Set<Id> | undefined {
  let over: Record<Id, Node> | undefined = nodes;
  while (over && over !== lib) over = nodesUnder(over);
  if (!over) return undefined;
  const out = new Set<Id>();
  for (let v = nodes; v !== lib; v = nodesUnder(v)!) for (const id of Object.keys(rawNodes(v))) out.add(id);
  return out;
}
// The ids whose node differs between two versions, read from their own
// nodes when one sits over the other or both over the same nodes: in
// `next`'s order, then those gone in `before`'s order, as a walk of both
// gives them. Undefined when neither is so.
export function changedOver(before: Record<Id, Node>, next: Record<Id, Node>): Id[] | undefined {
  const under = nodesUnder(next);
  if (!under) return undefined;
  const order = (v: Record<Id, Node>) => {
    const { first, u, added } = overParts(v, under), F = first?.length ?? 0, at = new Map<Id, number>();
    first?.forEach((id, i) => at.set(id, i));
    added.forEach((id, i) => at.set(id, F + u.ids.length + i));
    return (id: Id) => at.get(id) ?? F + u.at.get(id)!;
  };
  if (under === before) {
    const { first, u, changed, added } = overParts(next, before);
    const there = changed.filter((c) => c[1] !== undefined).sort((a, b) => a[0] - b[0]).map((c) => u.ids[c[0]]);
    const gone = changed.filter((c) => c[1] === undefined).sort((a, b) => a[0] - b[0]).map((c) => u.ids[c[0]]);
    return [...(first ?? []), ...there, ...added, ...gone];
  }
  if (nodesUnder(before) !== under) return undefined;
  const ids = new Set([...Object.keys(rawNodes(before)), ...Object.keys(rawNodes(next))].filter((id) => before[id] !== next[id]));
  const inNext = [...ids].filter((id) => next[id] !== undefined), gone = [...ids].filter((id) => next[id] === undefined);
  const n = order(next), b = order(before);
  return [...inNext.sort((x, y) => n(x) - n(y)), ...gone.sort((x, y) => b(x) - b(y))];
}
// The ids a version over another holds itself (changed, added or taken
// out), in no set order; every id when it is over none.
export const ownNodeIds = (nodes: Record<Id, Node>): Id[] => Object.keys(rawNodes(nodes));
// The ids a version and those between it and `base` hold, in no set order,
// some twice; undefined where it isn't over base.
export function ownDownTo(nodes: Record<Id, Node>, base: Record<Id, Node>): Id[] | undefined {
  const out: Id[] = [];
  for (let at: Record<Id, Node> | undefined = nodes; at !== base; at = nodesUnder(at)) { if (!at) return undefined; for (const id of ownNodeIds(at)) out.push(id); }
  return out;
}
// The ids whose node differs between two versions, in no set order, read
// from the nodes each holds itself: when one sits over the other or both
// over the same (changedOver without its order). Undefined when neither is so.
export function changedOwn(a: Record<Id, Node>, b: Record<Id, Node>): Id[] | undefined {
  const ua = nodesUnder(a), ub = nodesUnder(b);
  const own = ub === a ? ownNodeIds(b) : ua === b ? ownNodeIds(a) : ua && ua === ub ? [...new Set([...ownNodeIds(a), ...ownNodeIds(b)])] : undefined;
  return own?.filter((id) => a[id] !== b[id]);
}
export function nodeValues(nodes: Record<Id, Node>): Node[] {
  const under = nodesUnder(nodes);
  if (!under) return Object.values(nodes);
  const { raw, first, u, changed, added } = overParts(nodes, under);
  let values: (Node | undefined)[] = u.values.slice();
  for (const [i, n] of changed) values[i] = n;
  if (changed.some((c) => c[1] === undefined)) values = values.filter((n) => n !== undefined);
  for (const id of added) values.push(raw[id]);
  return (first?.length ? [...first.map((id) => raw[id]), ...values] : values) as Node[];
}
export const nodeEntries = (nodes: Record<Id, Node>): [Id, Node][] => (nodesUnder(nodes) ? nodeIds(nodes).map((id) => [id, nodes[id]]) : Object.entries(nodes));
// A plain object of the nodes a version holds, for comparing or sending.
export const plainNodes = (nodes: Record<Id, Node>): Record<Id, Node> => (nodesUnder(nodes) ? Object.fromEntries(nodeEntries(nodes)) : nodes);
// A copy to change: over the same nodes, its own copied.
export const copyNodes = (nodes: Record<Id, Node>): Record<Id, Node> => {
  const under = nodesUnder(nodes);
  // A plain version copied is read as never changed after (a pass copies
  // what it is given before changing it): the copy sits over it.
  if (!under) return checked(Object.create(nodes));
  const out = Object.assign(Object.create(under), rawNodes(nodes)), first = firstIds.get(rawNodes(nodes));
  if (first) firstIds.set(out, first);
  return checked(out);
};
// A copy with `more` put in (a merge where `more` wins), each read whole.
export function withNodes(nodes: Record<Id, Node>, ...more: Record<Id, Node>[]): Record<Id, Node> {
  const over = joinedOver([nodes, ...more]);
  if (over) return over;
  const out = copyNodes(nodes);
  for (const m of more) for (const id of nodeIds(m)) out[id] = m[id];
  return out;
}
// Several versions put together, the later winning, as nodes over those
// under one of them (each other one over the same or over none), or null
// when none is over any. Each is read for its own nodes only; the nodes of
// those before the first that is over some are listed first (nodeIds), as
// a merge of plain objects gives them. `clashes`: a merge's, two different
// nodes under one id.
function joinedOver(parts: Record<Id, Node>[], clashes?: Id[]): Record<Id, Node> | null {
  const at = parts.findIndex((p) => nodesUnder(p));
  if (at < 0) return null;
  const under = nodesUnder(parts[at])!;
  if (!parts.every((p) => !nodesUnder(p) || nodesUnder(p) === under)) return null;
  const out: Record<Id, Node> = Object.create(under), mine = rawNodes(out), first: Id[] = [];
  const seen = new Set<Id>();
  parts.forEach((p, i) => {
    const over = !!nodesUnder(p);
    const pf = over ? firstIds.get(rawNodes(p)) : undefined;
    for (const id of over ? [...(pf ?? []), ...Object.keys(rawNodes(p))] : Object.keys(p)) {
      const n = p[id];
      if (clashes) { const old = Object.hasOwn(mine, id) ? mine[id] : i > at ? under[id] : undefined; if (old && n && old !== n && !sameNode(old, n)) clashes.push(id); }
      if (!seen.has(id) && !(id in under) && (i < at || (i === at && pf?.includes(id)))) first.push(id);
      seen.add(id);
      if (n !== under[id] || Object.hasOwn(mine, id)) mine[id] = n;
    }
  });
  if (first.length) firstIds.set(mine, [...new Set(first)]);
  return checked(out);
}
// A version with some ids it holds itself renamed (stable-ids.ts), over
// the same nodes: its own listed in the order they were, so it reads as
// a plain copy renamed in place would, and what sits over it finds the
// nodes under kept (a plain copy was a new 58,000 nodes under each pass
// after machine's choice, every index of them made again a recompile).
// `mapped`: the nodes put in, by the id they had. Null when it's over
// none or a renamed id is in the nodes under, whose place is the old id's.
export function renamedOver(nodes: Record<Id, Node>, rename: ReadonlyMap<Id, Id>, mapped: ReadonlyMap<Id, Node>): Record<Id, Node> | null {
  const under = nodesUnder(nodes);
  if (!under) return null;
  for (const [a, b] of rename) if (a in under || b in under) return null;
  const raw = rawNodes(nodes), out: Record<Id, Node> = Object.create(under);
  for (const id of Object.keys(raw)) { const n = mapped.get(id); out[n ? n.id : id] = n ?? raw[id]; }
  for (const [id, n] of mapped) if (!Object.hasOwn(raw, id) && n !== under[id]) out[n.id] = n;
  const first = firstIds.get(raw);
  if (first) firstIds.set(out, first.map((id) => rename.get(id) ?? id));
  return checked(out);
}
// Takes a node out.
export const dropNode = (nodes: Record<Id, Node>, id: Id): void => {
  const under = nodesUnder(nodes);
  if (under && id in under) (nodes as Record<Id, Node | undefined>)[id] = undefined;
  else delete nodes[id];
};

// 130 random bits, as 26 base-32 characters (digits and a to v). At that
// size two programs of a billion nodes each share an id with a chance of
// about 1 in 10^21, so ids from different authors can be mixed freely.
// Older programs have 8-character ids; both kinds live side by side.
// Published code (src/lang/modules.ts) is named by its content hash instead:
// a def is `@` and its 26-character hash, and the nodes inside it are that
// and their place in it (`@…:3`).
// What a generated id looks like, for finding ids inside text (comment
// references, solver variable names). Longer form first.
export const ID_PATTERN = "@[0-9a-v]{26}(?::[0-9]+)?|[0-9a-v]{26}|[0-9a-f]{8}";
export const isPublished = (id: Id) => id.startsWith("@");
// "{3fa2c19e}" inside a comment is a reference to that node, shown by name.
export const resolveRefs = (text: string, name: (id: Id) => string) =>
  text.replace(new RegExp(`\\{(${ID_PATTERN})\\}`, "g"), (_, ref) => name(ref));
// 26 random base-32 digits. The random bytes come from a pool filled 64 KB
// at a time: asking the system for 26 bytes per id was an eighth of
// compiling Bounce (C67), where staging makes hundreds of thousands.
const DIGITS = "0123456789abcdefghijklmnopqrstuv";
const pool = new Uint8Array(26 * 2520);
let at = pool.length;
export function freshId(): Id {
  let id = "";
  if (drawn) for (let i = 0; i < 5; i++) { const x = drawn(); for (let k = 0; k < (i < 4 ? 6 : 2); k++) id += DIGITS[(x >>> (5 * k)) & 31]; }
  else {
    if (at + 26 > pool.length) { crypto.getRandomValues(pool); at = 0; }
    for (let i = 0; i < 26; i++) id += DIGITS[pool[at++] & 31];
  }
  if (making) making.add(id);
  return id;
}
// Inside `idsSeeded(seed, f)`, freshId draws its ids from a generator
// seeded by `seed` (mulberry32), so a compile of the same program makes
// the same ids in the same order each time, and an edit that keeps the
// program's shape (a number changed) makes the same ones too: the check
// cache finds the groups a pass's check again holds (L266). Ids made
// outside stay random. A seed is used once per compile; the same seed in
// two compiles is what makes their ids the same.
let drawn: (() => number) | null = null, drawnAt: { a: number } | null = null;
export function idsSeeded<T>(seed: string, f: () => T): T {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const at = { a: h >>> 0 };
  const next = () => { let a = (at.a = (at.a + 0x6d2b79f5) | 0); let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
  const outer = drawn, outerAt = drawnAt;
  drawn = next;
  drawnAt = at;
  try { return f(); } finally { drawn = outer; drawnAt = outerAt; }
}
// Where the seeded ids have got to (null outside idsSeeded), and a move
// there: a step taken from what it made before (literals-again.ts) leaves
// the ids where making it would have, so the steps after make theirs.
export const idsPlace = (): number | null => (drawnAt ? drawnAt.a : null);
export const moveIdsTo = (a: number): void => { if (drawnAt) drawnAt.a = a; };
// The ids freshId made while f ran (stable-ids.ts names them by what they
// hold).
let making: Set<Id> | null = null;
export function idsMadeBy<T>(f: () => T): { result: T; made: Set<Id> } {
  const outer = making, made = new Set<Id>();
  making = made;
  try { return { result: f(), made }; } finally { making = outer; if (outer) for (const id of made) outer.add(id); }
}

// The same node with every id in it passed through f: its own, its
// children's, and the ones it points at. Record keys that are ids (a solve's
// ports) are renamed too, and kept in a fixed order.
// The literal a literal was copied from under another id (by mapIds,
// as a rewrite copies a definition), followed back to the first: what a
// choice kept but for its literals puts a new value into (represented.ts).
const litOrigins = new WeakMap<Node, Id>();
export const litOrigin = (n: Node): Id | undefined => litOrigins.get(n);
export function mapIds(n: Node, f: (id: Id) => Id): Node {
  const rec = (r: Record<string, Id>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [f(k), f(v)] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
  switch (n.kind) {
    case "lit": { const m = n.of ? { ...n, id: f(n.id), of: f(n.of) } : { ...n, id: f(n.id) }; if (m.id !== n.id) litOrigins.set(m, litOrigins.get(n) ?? n.id); return m; }
    case "binder": case "builtin": case "hole": return { ...n, id: f(n.id) };
    case "ref": return { ...n, id: f(n.id), target: f(n.target) };
    case "call": return isBound(n) ? { ...n, id: f(n.id), fn: f(n.fn), given: rec(n.given), binds: rec(n.binds), body: f(n.body) } : n.given ? { ...n, id: f(n.id), fn: f(n.fn), given: rec(n.given) } : { ...n, id: f(n.id), fn: f(n.fn), args: n.args.map(f) };
    case "lambda": return { ...n, id: f(n.id), params: n.params.map(f), body: f(n.body), ...(n.results ? { results: n.results.map(f) } : {}) };
    case "def": return { ...n, id: f(n.id), body: n.body === null ? null : f(n.body), ...(n.way ? { way: f(n.way) } : {}) };
    case "typedef": return { ...n, id: f(n.id), params: n.params.map(f), variants: n.variants.map(f), ...(n.row ? { row: n.row.map(f) } : {}) };
    case "variant": return { ...n, id: f(n.id), fields: n.fields.map(f), ...(n.params ? { params: n.params.map(f) } : {}), ...(n.has ? { has: n.has.map(f) } : {}) };
    case "field": return { ...n, id: f(n.id), type: f(n.type), ...(n.same ? { same: f(n.same) } : {}) };
    case "tref": return { ...n, id: f(n.id), target: f(n.target), args: n.args.map(f) };
    case "tfun": return { ...n, id: f(n.id), params: n.params.map(f), result: f(n.result), ...(n.effects ? { effects: n.effects.map(f) } : {}) };
    case "match": return { ...n, id: f(n.id), scrutinee: f(n.scrutinee), arms: n.arms.map(f), otherwise: n.otherwise === null ? null : f(n.otherwise), ...(n.name ? { name: f(n.name) } : {}) };
    case "fold": return { ...n, id: f(n.id), scrutinee: f(n.scrutinee), arms: n.arms.map(f) };
    case "arm": return { ...n, id: f(n.id), variant: f(n.variant), ...(n.value ? { value: f(n.value) } : {}), binds: n.binds.map(f), results: n.results.map((r) => (r === null ? null : f(r))), body: f(n.body) };
  }
}

export function get<K extends Kind>(code: Code, id: Id, kind?: K): NodeOf<K> {
  const n = code.nodes[id];
  if (!n) throw new Error(`no node ${id}`);
  if (kind && n.kind !== kind) throw new Error(`node ${id} is ${n.kind}, expected ${kind}`);
  return n as NodeOf<K>;
}

// Every attribute of every kind of node, said once (L178b,
// FOUNDATIONS-2026-11-03.md §1): a child slot (nodes under this one, in
// the order walkers visit them), a reference to a node elsewhere, an
// attribute that is part of the meaning (the hash must cover it, hash.ts),
// or one that only shapes how it is shown. The type makes it complete: a
// new attribute on a kind that isn't listed here doesn't typecheck.
export type Slot = "child" | "ref" | "meaning" | "presentation";
type Schema = { [K in Kind]: { readonly [A in Exclude<keyof Extract<Node, { kind: K }>, "id" | "kind">]-?: Slot } };
export const SCHEMA: Schema = {
  lit: { value: "meaning", unit: "meaning", of: "meaning", digits: "meaning" },
  binder: { unit: "meaning" },
  ref: { target: "ref" },
  // A plain call's args, or a use's given, binds and body.
  call: { fn: "child", args: "child", given: "child", binds: "child", body: "child" },
  // `results` names the parts of the tuple the body gives: binders, so
  // children, which the hash leaves out (the body's tuple says how many).
  lambda: { params: "child", body: "child", results: "child" },
  def: { body: "child", way: "ref", cost: "meaning" },
  builtin: { op: "meaning" },
  hole: {},
  typedef: { params: "child", variants: "child", effect: "meaning", interface: "meaning", unique: "meaning", row: "ref", pure: "meaning" },
  variant: { params: "child", fields: "child", returns: "child", later: "meaning", private: "meaning", has: "child" },
  field: { type: "child", same: "ref" },
  tref: { target: "ref", args: "child", unit: "meaning" },
  tfun: { params: "child", result: "child", effects: "ref", ports: "meaning" },
  match: { name: "child", scrutinee: "child", arms: "child", otherwise: "child" },
  fold: { scrutinee: "child", arms: "child" },
  arm: { value: "child", variant: "ref", binds: "child", results: "child", body: "child" },
};

// Each kind's child slots, in the order SCHEMA lists them.
const CHILD_SLOTS: Record<string, string[]> = Object.fromEntries(Object.entries(SCHEMA).map(([k, slots]) => [k, Object.entries(slots as Record<string, Slot>).filter(([, s]) => s === "child").map(([a]) => a)]));

// The ids in one attribute's value pushed onto out: an id, a list of ids
// (nulls skipped), or a record of them.
function pushIds(out: Id[], v: unknown): void {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) { for (const x of v) if (typeof x === "string") out.push(x); }
  else if (v && typeof v === "object") for (const k in v) out.push((v as Record<string, Id>)[k]);
}

// The nodes under n, in the order its kind's child slots are listed.
export function children(n: Node): Id[] {
  const slots = CHILD_SLOTS[n.kind];
  if (!slots) return [];
  const out: Id[] = [];
  for (const a of slots) pushIds(out, (n as Record<string, unknown>)[a]);
  // A condition's results are among its parameters (L225d): each once.
  return n.kind === "lambda" && n.results ? [...new Set(out)] : out;
}

// Every node id under `root`, in pre-order. Does not follow refs.
// Kept by the root's node object with the node objects it met, and given
// again in any version of the nodes while each is still the one there: a
// copy of the program changing a few nodes walks only the definitions
// holding them (a version changed in place walks again too).
// A few walks a root: a compile's passes hold one definition's root under
// other nodes in their versions, and one walk a root was walked again in
// each, so a walk wasn't the same array from one compile to the next
// (stage 4: 59 of machine's 339 definitions, their nodes all the same).
type Walk = { ids: Id[]; met: Node[] };
const subtreesKept = new WeakMap<Node, Walk[]>();
const WALKS = 4;
function subtreeWalk(nodes: Record<Id, Node>, root: Id): Walk {
  const rn = nodes[root], ks = rn && subtreesKept.get(rn);
  if (ks) for (let j = 0; j < ks.length; j++) {
    const k = ks[j], { ids, met } = k;
    let same = true;
    for (let i = 1; i < ids.length; i++) if (nodes[ids[i]] !== met[i]) { same = false; break; }
    if (same) { if (j) { ks.splice(j, 1); ks.unshift(k); } return k; }
  }
  const ids = walked(nodes, root), w = { ids, met: ids.map((id) => nodes[id]) };
  if (rn) { if (ks) { ks.unshift(w); if (ks.length > WALKS) ks.pop(); } else subtreesKept.set(rn, [w]); }
  return w;
}
export function subtree(code: Code, root: Id): Id[] {
  return subtreeWalk(code.nodes, root).ids.slice();
}
// The same, not to be changed by the caller; the same array while the
// nodes under root are the same objects (a key for what is read of them).
export const subtreeKept = (code: Code, root: Id): readonly Id[] => subtreeWalk(code.nodes, root).ids;
function walked(nodes: Record<Id, Node>, root: Id): Id[] {
  const out: Id[] = [];
  // What is still to walk, the next at the end (I9011: no JavaScript call
  // per level, so an expression may nest as deep as memory holds).
  const left: Id[] = [root];
  while (left.length) {
    const id = left.pop()!, from = left.length;
    out.push(id);
    const n = nodes[id];
    const slots = CHILD_SLOTS[n.kind];
    if (!slots) continue;
    if (n.kind === "lambda" && n.results) left.push(...children(n));
    else {
      const o = n as Record<string, unknown>;
      for (const a of slots) {
        const v = o[a];
        if (typeof v === "string") left.push(v);
        else if (Array.isArray(v)) { for (const x of v) if (typeof x === "string") left.push(x); }
        else if (v && typeof v === "object") for (const k in v) left.push((v as Record<string, Id>)[k]);
      }
    }
    for (let i = from, j = left.length - 1; i < j; i++, j--) { const x = left[i]; left[i] = left[j]; left[j] = x; }
  }
  return out;
}

// Defs and builtins that `root` reaches through refs, transitively. This is
// all a "package" is: the closure of what a definition depends on.
export function dependencies(code: Code, root: Id): Id[] {
  return [...dependenciesOfAll(code, [root])];
}
// The same for several roots, each definition walked once however many
// roots reach it (I315: Build targets asks of every own definition, and
// a root at a time walked machine's shared ones 140 times).
// `into`: what is found is added to it, and what it holds is taken as
// walked already (with all it reaches).
export function dependenciesOfAll(code: Code, roots: Id[], into?: Set<Id>): Set<Id> {
  const seen = into ?? new Set<Id>();
  const owner = ownerOfTypeParts(code);
  // Depth first, each found added before what it reaches, as callers
  // read the order.
  const visit = (id: Id) => {
    for (let t of targetsUnder(code, id)) {
      t = owner.get(t) ?? t;
      if (seen.has(t)) continue;
      const d = code.nodes[t] as Node | undefined; // a name may point at nothing
      if (d?.kind === "def" || d?.kind === "builtin") { seen.add(t); visit(t); }
    }
  };
  for (const r of roots) visit(r);
  return seen;
}
// What the nodes under `root` refer to (a ref's or tref's target, an arm's
// variant, a function type's effects, a type's row), each once, before
// owners: kept by the subtree's walk, so a definition no edit touched is
// read again by none (stage 4, per-definition summaries).
const targetsKept = new WeakMap<readonly Id[], readonly Id[]>();
export function targetsUnder(code: Code, root: Id): readonly Id[] {
  const ids = subtreeKept(code, root);
  let out = targetsKept.get(ids);
  if (out) return out;
  const found = new Set<Id>();
  for (const n of ids) {
    const node = code.nodes[n];
    const target = node.kind === "ref" ? node.target : node.kind === "tref" ? node.target : node.kind === "arm" ? node.variant : null;
    if (target) found.add(target);
    if (node.kind === "tfun") for (const e of node.effects ?? []) found.add(e);
    else if (node.kind === "typedef") for (const r of node.row ?? []) found.add(r);
  }
  targetsKept.set(ids, (out = [...found]));
  return out;
}

// Nodes of the same id and content as ones met before given as those
// (stage 4): a pass that makes a definition again as it was hands on the
// objects the caches kept by node (subtree walks, what a definition
// refers to) already know, so an edit's recompile reads again only what
// it changed. Content: each field the same value, a list or record of ids
// the same ids.
const steadyKept = keptMap<Id, Node[]>(), STEADY_VERSIONS = 4;
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype;
const sameField = (a: unknown, b: unknown, depth = 0): boolean => {
  if (a === b) return true;
  if (depth > 8) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameField(x, b[i], depth + 1));
  if (plain(a) && plain(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && sameField(a[k], b[k], depth + 1));
  }
  return false;
};
const sameSteady = (a: Node, b: Node): boolean => {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && sameField((a as unknown as Record<string, unknown>)[k], (b as unknown as Record<string, unknown>)[k]));
};
// Over other nodes (the library's), only the nodes it holds itself: those
// under are the same objects in every compile (machine: the library's
// 50,000 looked up each time, 20 ms of an edit's choice).
export function steadied(code: Code, defs?: readonly Id[]): Code {
  if (steadyKept.size > 200_000) steadyKept.clear();
  let swap: Record<Id, Node> | null = null;
  const under = defs ? undefined : nodesUnder(code.nodes);
  const ids = under ? ownNodeIds(code.nodes) : (defs ?? code.defs).flatMap((d) => subtreeKept(code, d));
  for (const id of ids) {
    const n = code.nodes[id];
    if (!n) continue;
    const ks = steadyKept.get(id);
    if (!ks) { steadyKept.set(id, [n]); continue; }
    if (ks[0] === n) continue;
    // A few versions an id: the passes give one node other contents in
    // turn (a literal given its type), each met again next compile.
    const j = ks.findIndex((k) => k === n || sameSteady(k, n));
    if (j < 0) { ks.unshift(n); if (ks.length > STEADY_VERSIONS) ks.pop(); continue; }
    const k = ks[j];
    if (j) { ks.splice(j, 1); ks.unshift(k); }
    if (k !== n) (swap ??= {})[id] = k;
  }
  if (!swap) return code;
  const out = { ...code, nodes: withNodes(code.nodes, swap) };
  const layer = layers.get(code);
  if (layer) layers.set(out, layer);
  return out;
}

// Variants and fields are referred to directly (constructors, projections);
// this finds the def whose typedef they belong to.
// A program derived from another by nodes that are none of a type's
// (each of a palette's fillings) has its base's, worked out once (E103:
// the modes of each filling's solves asked for it, 30 ms a hole).
const ownersKept = new WeakMap<Code, Map<Id, Id>>();
const ownersOf = new WeakMap<Code, { defs: Id[]; n: number; nodes: Record<Id, Node>; map: Map<Id, Id> }>();
const typePart = (n: Node | undefined) => n?.kind === "def" || n?.kind === "typedef" || n?.kind === "variant";
export function ownerOfTypeParts(code: Code): Map<Id, Id> {
  const from = derived.get(code);
  if (from && from.base !== code && code.defs.length === from.base.defs.length && ![...from.changed].some((id) => typePart(code.nodes[id]) || typePart(from.base.nodes[id]))) {
    let kept = ownersKept.get(from.base);
    if (!kept) ownersKept.set(from.base, (kept = ownerOfTypeParts(from.base)));
    return kept;
  }
  // Once per version (dependencies asks for every root it walks from:
  // 206 times in a compile of machine, over 15 versions, 34 ms). A pass
  // adding to a version in place (dsl.ts) pushes a def, so a version with
  // other defs or nodes than when it was found finds it again.
  const was = ownersOf.get(code);
  if (was && was.defs === code.defs && was.n === code.defs.length && was.nodes === code.nodes) return was.map;
  const out = new Map<Id, Id>();
  ownersOf.set(code, { defs: code.defs, n: code.defs.length, nodes: code.nodes, map: out });
  // Every def is a top-level one, so the defs list is enough: a scan of
  // every node made it the slow part of checking a palette's offers.
  for (const d of code.defs) {
    const n = code.nodes[d];
    if (n?.kind !== "def" || !n.body || code.nodes[n.body]?.kind !== "typedef") continue;
    for (const v of (code.nodes[n.body] as NodeOf<"typedef">).variants) {
      out.set(v, n.id);
      for (const f of (code.nodes[v] as NodeOf<"variant">).fields) out.set(f, n.id);
    }
  }
  return out;
}

// Semantic edit: swap the node at `id` for a new subtree, keeping the id so
// everything attached to it (names, comments, hints, layout) stays attached.
export function replace(code: Code, id: Id, build: (code: Code) => NodeData): Code {
  const next: Code = { nodes: copyNodes(code.nodes), defs: code.defs };
  next.nodes[id] = { ...build(next), id } as Node;
  return next;
}

// Where `id` hangs in the tree: its parent and the slot it occupies.
// A solve's given value hangs under its port's name (`key`, slot "given").
export function parentOf(code: Code, id: Id): { parent: Id; slot: string; index?: number; key?: string } | null {
  for (const n of nodeValues(code.nodes)) {
    if (isCall(n)) {
      if (n.fn === id) return { parent: n.id, slot: "fn" };
      const i = n.args.indexOf(id);
      if (i >= 0) return { parent: n.id, slot: "args", index: i };
    } else if (n.kind === "lambda" && n.body === id) return { parent: n.id, slot: "body" };
    else if ((n.kind === "match" || n.kind === "fold") && n.scrutinee === id) return { parent: n.id, slot: "scrutinee" };
    else if (n.kind === "match" && n.otherwise === id) return { parent: n.id, slot: "otherwise" };
    else if ((n.kind === "arm" || isUse(n)) && n.body === id) return { parent: n.id, slot: "body" };
    else if (isUse(n)) {
      if (n.fn === id) return { parent: n.id, slot: "fn" };
      const key = Object.keys(n.given).find((k) => n.given[k] === id); if (key !== undefined) return { parent: n.id, slot: "given", key };
    }
    else if (n.kind === "def" && n.body === id) return { parent: n.id, slot: "body" };
  }
  return null;
}

// parentOf for a version of the code nothing changes any more (the
// editor's: each edit makes a new Code): one scan indexes every node's
// parent, then each look-up is constant (BACKLOG E200). parentOf itself
// scans every time, since an edit in progress changes its nodes in place.
type Parent = NonNullable<ReturnType<typeof parentOf>>;
const parentIndex = new WeakMap<Code, Map<Id, Parent>>();
// On the library's layer only the program's own nodes are indexed, and a
// library node's parent is the layer's, indexed once (I167: the ~27,000
// nodes were indexed again at each edit's panels, 27 ms of + New
// definition's Create in Chromium).
export function parentAt(code: Code, id: Id): Parent | null {
  const layer = layers.get(code);
  if (layer && !derived.has(code) && !parentIndex.has(code)) {
    let own = ownParents.get(code);
    if (!own) ownParents.set(code, (own = parentsOf(ownNodes(code))));
    const p = own.get(id);
    if (p) return p;
    // A node of the program's own has its parent among its own, or none.
    if (!layer.nodes[id]) return null;
    if (code.nodes[id] !== layer.nodes[id]) return parentAtFull(code, id);
    const q = parentAt(layer, id);
    return !q || code.nodes[q.parent] === layer.nodes[q.parent] ? q : parentAtFull(code, id);
  }
  return parentAtFull(code, id);
}
const ownParents = new WeakMap<Code, Map<Id, Parent>>();
function parentAtFull(code: Code, id: Id): Parent | null {
  let m = parentIndex.get(code);
  if (!m) parentIndex.set(code, (m = parentsOf(nodeValues(code.nodes))));
  return m.get(id) ?? null;
}
function parentsOf(nodes: Iterable<Node>): Map<Id, Parent> {
  {
    const at = new Map<Id, Parent>();
    const put = (child: Id | null | undefined, p: Parent) => { if (child != null && !at.has(child)) at.set(child, p); };
    for (const n of nodes) {
      if (isCall(n)) { put(n.fn, { parent: n.id, slot: "fn" }); n.args.forEach((a, i) => put(a, { parent: n.id, slot: "args", index: i })); }
      else if (n.kind === "lambda" || n.kind === "arm" || n.kind === "def") put(n.body, { parent: n.id, slot: "body" });
      else if (n.kind === "match" || n.kind === "fold") { put(n.scrutinee, { parent: n.id, slot: "scrutinee" }); if (n.kind === "match") put(n.otherwise, { parent: n.id, slot: "otherwise" }); }
      else if (isUse(n)) { put(n.fn, { parent: n.id, slot: "fn" }); put(n.body, { parent: n.id, slot: "body" }); for (const key of Object.keys(n.given)) put(n.given[key], { parent: n.id, slot: "given", key }); }
    }
    return at;
  }
}

// Semantic edit: put a different node in the slot `id` occupies. The old
// subtree keeps its ids (so it can be moved elsewhere, e.g. into a wrapper).
export function swapIn(code: Code, id: Id, replacement: Id): Code {
  const at = parentOf(code, id);
  if (!at) throw new Error(`${id} has no parent`);
  const next: Code = { nodes: copyNodes(code.nodes), defs: code.defs };
  const p = { ...next.nodes[at.parent] } as Record<string, unknown>;
  if (at.slot === "args") {
    const args = [...(p.args as Id[])];
    args[at.index!] = replacement;
    p.args = args;
  } else if (at.slot === "given") p.given = { ...(p.given as Record<string, Id>), [at.key!]: replacement };
  else p[at.slot] = replacement;
  next.nodes[at.parent] = p as unknown as Node;
  return next;
}

// Drop nodes no def or builtin can reach (after deletes and replacements).
export function collect(code: Code): Code {
  const keep = new Set<Id>();
  for (const n of nodesOfKindIn(code.nodes, "builtin")) if (n.kind === "builtin") keep.add(n.id);
  for (const d of code.defs) for (const id of subtree(code, d)) keep.add(id);
  // Nodes over others stay over them, the unreached taken out: a plain
  // copy of every node (the MCP's each new definition, 50,000 nodes on the
  // library) was kept by each version after, 3 MB an edit (I317).
  if (nodesUnder(code.nodes)) {
    const nodes = copyNodes(code.nodes);
    for (const id of nodeIds(code.nodes)) if (!keep.has(id)) dropNode(nodes, id);
    return { nodes, defs: code.defs };
  }
  return { nodes: Object.fromEntries(nodeEntries(code.nodes).filter(([id]) => keep.has(id))), defs: code.defs };
}

export class MergeClash extends Error {
  ids: Id[];
  constructor(ids: Id[]) {
    super(`these ids name different nodes in the programs being merged: ${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}`);
    this.ids = ids;
  }
}

// Put programs together. The same node in two of them (a shared library)
// is fine; two different nodes under one id is refused, never overwritten.
export function merge(...codes: Code[]): Code {
  const clashes: Id[] = [];
  // Over the nodes under one of them (joinedOver).
  const over = joinedOver(codes.map((c) => c.nodes), clashes);
  if (over) {
    if (clashes.length) throw new MergeClash(clashes);
    return { nodes: over, defs: [...new Set(codes.flatMap((c) => c.defs))] };
  }
  const nodes: Record<Id, Node> = {};

  for (const c of codes) {
    const from = c.nodes;
    for (const id in from) {
      const n = from[id], old = nodes[id];
      if (old && old !== n && !sameNode(old, n)) clashes.push(id);
      nodes[id] = n;
    }
  }
  if (clashes.length) throw new MergeClash(clashes);
  return { nodes, defs: [...new Set(codes.flatMap((c) => c.defs))] };
}

// A program over a layer of code under it (the library): `merge(layer,
// code)` as nodes over the layer's, with only the program's own nodes its
// own (no copy of the ~50,000).
export function mergeOver(layer: Code, code: Code): Code {
  const clashes: Id[] = [];
  for (const id of nodeIds(code.nodes)) { const old = layer.nodes[id], n = code.nodes[id]; if (old && old !== n && !sameNode(old, n)) clashes.push(id); }
  if (clashes.length) throw new MergeClash(clashes);
  return { nodes: nodesOver(layer.nodes, code.nodes), defs: [...new Set([...layer.defs, ...code.defs])] };
}

// Whatever order its keys were read or built in (a saved node's are
// sorted, SAVED-FORMAT.md).
const sameNode = (a: Node, b: Node) => JSON.stringify(a) === JSON.stringify(b) || sameValue(a, b);
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined), kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

// A program made from another by changing a few nodes (the palette's
// filled programs, BACKLOG E133b), and those nodes: what is found by
// scanning every node can start from the other program's.
// `stable`: a node not changed is the base's own object, and so is every
// node it reaches, so what was picked of it stands (a program on its layer).
// `same`: only that a node not changed is the base's own object and none
// is gone, so a scan keeps the base's picks but for the changed (a
// palette's filled program, written into a copy of the base's nodes).
export const derived = new WeakMap<Code, { base: Code; changed: Set<Id>; stable?: boolean; same?: boolean }>();
export function derivedFrom(code: Code, base: Code, changed: Iterable<Id>, same = false) { derived.set(code, { base, changed: new Set(changed), ...(same ? { same } : {}) }); }
const picked = new WeakMap<Code, Map<string, Id[]>>();
// Programs checked many times as they are (the library, each of its
// definitions' bodies typed when first asked: infer.ts libraryLater): their
// scans and parents are found once and kept, as a base's are.
const kept = new WeakSet<Code>();
export function scanOnce(code: Code) { kept.add(code); }
// The picks but the changed ones: a copy, and the few changed among them
// taken out by their positions, not a test of each pick (I167c: a filled
// program's scans each read the thousands of the base's).
const positions = new WeakMap<Id[], Map<Id, number>>();
function without(picks: Id[], changed: Set<Id>): Id[] {
  if (changed.size > 64) return picks.filter((id) => !changed.has(id));
  let at = positions.get(picks);
  if (!at) positions.set(picks, (at = new Map(picks.map((id, i) => [id, i]))));
  const drop: number[] = [];
  for (const id of changed) { const i = at.get(id); if (i !== undefined) drop.push(i); }
  const out = picks.slice();
  if (drop.length) { drop.sort((a, b) => b - a); for (const i of drop) out.splice(i, 1); }
  return out;
}
const picksOf = (code: Code, kind: string, keep: (n: Node) => boolean): Id[] => {
  let all = picked.get(code);
  if (!all) picked.set(code, (all = new Map()));
  let out = all.get(kind);
  if (!out) {
    // A base not itself derived is scanned once for each kind of pick, and
    // listing its ~44,000 nodes took 18 ms of each 20 ms scan: they are
    // listed once, as its picks are kept.
    let ns = derived.has(code) ? undefined : baseNodes.get(code.nodes);
    if (!ns && !derived.has(code)) baseNodes.set(code.nodes, (ns = nodeValues(code.nodes)));
    all.set(kind, (out = ns ? ns.filter(keep).map((n) => n.id) : nodesWhere(code, kind, keep)));
  }
  return out;
};
const baseNodes = new WeakMap<object, Node[]>();
// Each kind's nodes in a version of the nodes, in their order there: one
// walk, kept for every pass that asks of that version (the compiler
// redesign's program index, stage 1). A pass looking for its arms, calls
// or builtins reads those, not the ~50,000 nodes again (machine's compile
// walked every node some 30 times, a few ms a walk). Like every scan kept
// for a version, it holds while the nodes aren't changed in place.
// `of`: a kind's nodes and their places, undefined for a kind none is.
type KindIndex = { of(kind: string): { ns: Node[]; at: number[] } | undefined };
// An index made whole by one walk.
const walkedIndex = (each: (see: (n: Node, i: number) => void) => void): KindIndex => {
  const m = new Map<string, { ns: Node[]; at: number[] }>();
  each((n, i) => {
    let e = m.get(n.kind);
    if (!e) m.set(n.kind, (e = { ns: [], at: [] }));
    e.ns.push(n);
    e.at.push(i);
  });
  return { of: (kind) => m.get(kind) };
};
const kindsKept = new WeakMap<object, KindIndex>();
function kindIndex(nodes: Record<Id, Node>): KindIndex {
  let k = kindsKept.get(nodes);
  const under = k ? undefined : nodesUnder(nodes);
  // Not kept: read from its own nodes each time, it holds after a change in place.
  if (under) return kindsOver(nodes, under);
  if (!k) {
    k = walkedIndex((see) => { let i = 0; for (const id of nodeIds(nodes)) see(nodes[id], i++); });
    kindsKept.set(nodes, k);
  }
  return k;
}
// The index of nodes others sit over (which never change), by their
// place in its listing (underOf), kept.
const underKindsKept = new WeakMap<object, KindIndex>();
function underKinds(under: Record<Id, Node>, u: ReturnType<typeof underOf>): KindIndex {
  let k = underKindsKept.get(under);
  if (!k) {
    k = walkedIndex((see) => { for (let i = 0; i < u.values.length; i++) see(u.values[i], i); });
    underKindsKept.set(under, k);
  }
  return k;
}
// A version over other nodes: their index (kept, as they never change)
// with the version's own nodes put in, a kind none of them is or was
// shared as it is. Positions only order: those under are shifted past the
// ones listed first, the ones added come after.
// Kept by the version with what it held of its own, and found again while
// it holds the same (a version changed in place holds others): the passes
// before arithmetic each ask the same version for its refs or calls.
// Each kind it changes is merged when first asked for: a pass asks a
// version for one or two kinds, and merging every kind its own nodes are
// copied most of the index under (49 versions a recompile of machine's,
// 75 ms).
type OwnSeen = { first: Id[] | undefined; firstNodes: Node[]; changed: [number, Node | undefined][]; added: Id[]; addedNodes: Node[] };
const overKindsKept = new WeakMap<object, OwnSeen & { k: KindIndex }>();
const sameOwn = (w: OwnSeen, raw: Record<Id, Node>, first: Id[] | undefined, changed: [number, Node | undefined][], added: Id[]) =>
  (w.first?.length ?? 0) === (first?.length ?? 0) && (!first || first.every((id, i) => w.first![i] === id && w.firstNodes[i] === raw[id]))
  && w.changed.length === changed.length && changed.every((c, i) => w.changed[i][0] === c[0] && w.changed[i][1] === c[1])
  && w.added.length === added.length && added.every((id, i) => w.added[i] === id && w.addedNodes[i] === raw[id]);
function kindsOver(nodes: Record<Id, Node>, under: Record<Id, Node>): KindIndex {
  const { raw, first, u, changed, added } = overParts(nodes, under), uk = underKinds(under, u);
  if (!changed.length && !added.length && !first?.length) return uk;
  const was = overKindsKept.get(raw);
  if (was && sameOwn(was, raw, first, changed, added)) return was.k;
  // What it held when asked, copied: the merges made later read these,
  // not the version, which may be changed in place after.
  const firstNodes = (first ?? []).map((id) => raw[id]), addedNodes = added.map((id) => raw[id]);
  const k = kindsOverIn(first?.slice(), firstNodes, u, changed.slice(), addedNodes, uk);
  overKindsKept.set(raw, { first: first?.slice(), firstNodes, changed: changed.slice(), added: added.slice(), addedNodes, k });
  return k;
}
function kindsOverIn(first: Id[] | undefined, firstNodes: Node[], u: ReturnType<typeof underOf>, changed: [number, Node | undefined][], addedNodes: Node[], uk: KindIndex): KindIndex {
  const touched = new Set<string>();
  for (const [i, n] of changed) { touched.add(u.values[i].kind); if (n) touched.add(n.kind); }
  for (const n of firstNodes) touched.add(n.kind);
  for (const n of addedNodes) touched.add(n.kind);
  const F = first?.length ?? 0, U = u.ids.length;
  const merged = new Map<string, { ns: Node[]; at: number[] } | undefined>();
  // The under nodes' runs between the changes copied whole: a kind's
  // nodes are thousands (refs, calls), its changes a few.
  const merge = (kind: string) => {
    const ns: Node[] = [], at: number[] = [];
    firstNodes.forEach((n, j) => { if (n.kind === kind) { ns.push(n); at.push(j); } });
    const e = uk.of(kind), uns = e?.ns ?? none, uat = e?.at ?? [];
    // At each place changed: the under node there dropped when of the
    // kind, the node now there put in when of the kind.
    const steps = changed.filter(([i, n]) => n?.kind === kind || u.values[i].kind === kind).sort((a, b) => a[0] - b[0]);
    const run = (from: number, to: number) => {
      if (from >= to) return;
      for (let x = from; x < to; x++) ns.push(uns[x]);
      if (F) for (let x = from; x < to; x++) at.push(F + uat[x]);
      else for (let x = from; x < to; x++) at.push(uat[x]);
    };
    // The first place in uat at or after p.
    const seek = (p: number, lo: number) => { let hi = uat.length; while (lo < hi) { const m = (lo + hi) >> 1; if (uat[m] < p) lo = m + 1; else hi = m; } return lo; };
    let x = 0;
    for (const [p, n] of steps) {
      const y = seek(p, x);
      run(x, y);
      x = y;
      if (x < uat.length && uat[x] === p) x++;
      if (n?.kind === kind) { ns.push(n); at.push(F + p); }
    }
    run(x, uns.length);
    addedNodes.forEach((n, i) => { if (n.kind === kind) { ns.push(n); at.push(F + U + i); } });
    return ns.length ? { ns, at } : undefined;
  };
  return {
    of: (kind) => {
      if (!touched.has(kind)) return uk.of(kind);
      if (!merged.has(kind)) merged.set(kind, merge(kind));
      return merged.get(kind);
    },
  };
}
const none: Node[] = [];
export function nodesOfKind<K extends Kind>(code: Code, kind: K): readonly NodeOf<K>[] {
  return (kindIndex(code.nodes).of(kind)?.ns ?? none) as NodeOf<K>[];
}
// The same, of a version of the nodes.
export const nodesOfKindIn = (nodes: Record<Id, Node>, kind: Kind): readonly Node[] => kindIndex(nodes).of(kind)?.ns ?? none;
// The nodes of any of `kinds`, in their order in the nodes.
function nodesOfKinds(code: Code, kinds: readonly string[]): Node[] {
  if (kinds.length === 1) return (kindIndex(code.nodes).of(kinds[0])?.ns ?? none).slice();
  const k = kindIndex(code.nodes), all: [number, Node][] = [];
  for (const kind of kinds) { const e = k.of(kind); if (e) for (let j = 0; j < e.ns.length; j++) all.push([e.at[j], e.ns[j]]); }
  return all.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
export const forgetKinds = (nodes: object) => void kindsKept.delete(nodes);
// A program put on a layer of code under it, the library (load.ts base,
// L217). `scanningOnLayer` reads it, for one step that doesn't change it,
// as derived from the layer by the nodes that aren't the layer's own (the
// same object): each scan in the step reads the layer's picks, scanned
// once per process, and looks only at the rest. Which nodes those are is
// asked again at each step, since a program may be changed in place
// between. A pick must depend only on the node and the nodes it reaches,
// which on the layer are the layer's.
const layers = new WeakMap<Code, Code>();
export function onLayer(code: Code, layer: Code): Code { layers.set(code, layer); return code; }
export const layerOf = (code: Code): Code | undefined => layers.get(code);
// The nodes of a program on its layer that aren't the layer's, while
// `scanningOnLayer` reads it so.
export const offLayer = (code: Code): Set<Id> | undefined => { const d = derived.get(code); return d?.stable ? d.changed : undefined; };
const sizes = new WeakMap<object, number>();
const sizeOf = (nodes: Record<Id, Node>) => { let n = sizes.get(nodes); if (n === undefined) sizes.set(nodes, (n = nodeIds(nodes).length)); return n; };
const changedOnLayer = new WeakMap<object, { layer: Code; changed: Set<Id> }>();
// The targets some ref names, once per version of the nodes: on the
// library's layer the layer's own, found once, and the program's (I167k:
// the editor's panels each walked the ~27,000 nodes for theirs). A changed
// library node's old refs still count, which only adds names.
const refsKept = new WeakMap<object, Set<Id>>();
const refsIn = (ns: Iterable<Node | undefined>): Set<Id> => { const r = new Set<Id>(); for (const n of ns) if (n?.kind === "ref") r.add(n.target); return r; };
export function refTargets(code: Code): Set<Id> {
  let r = refsKept.get(code.nodes);
  if (r) return r;
  const layer = layers.get(code), own = layer && !derived.has(code) ? scanningOnLayer(code, () => offLayer(code)) : undefined;
  if (layer && own) {
    let under = refsKept.get(layer.nodes);
    if (!under) refsKept.set(layer.nodes, (under = refsIn(nodeValues(layer.nodes))));
    r = new Set(under);
    for (const t of refsIn([...own].map((id) => code.nodes[id]))) r.add(t);
  } else r = refsIn(nodeValues(code.nodes));
  refsKept.set(code.nodes, r);
  return r;
}
// The program's own nodes: on the library's layer those that aren't the
// layer's, else every node.
export function ownNodes(code: Code): Node[] {
  const own = layers.get(code) && !derived.has(code) ? scanningOnLayer(code, () => offLayer(code)) : undefined;
  return own ? [...own].flatMap((id) => (code.nodes[id] ? [code.nodes[id]] : [])) : nodeValues(code.nodes);
}
// The ids of a program on its layer that aren't the layer's as they are
// there (its own nodes, a layer node it changed or dropped), or undefined
// off a layer. Found once per version of the nodes, as sizeOf counts them
// once: an edit's check, its panels and its hole's fillings each scan on
// the layer, and each walked the ~27,000 ids again (I167i).
export function changedFromLayer(code: Code): Set<Id> | undefined {
  const layer = layers.get(code);
  if (!layer) return undefined;
  const kept = changedOnLayer.get(code.nodes);
  let changed = kept?.layer === layer ? kept.changed : undefined;
  if (!changed) {
    const under = layer.nodes;
    changed = new Set<Id>();
    if (nodesUnder(code.nodes) === under) {
      // Sitting right over the layer: only its own can differ (a node
      // taken out is its own, undefined), so the layer's ~27,000 aren't
      // walked (L266af).
      const raw = rawNodes(code.nodes);
      for (const id of Object.keys(raw)) if (raw[id] !== under[id]) changed.add(id);
    } else {
      let same = 0;
      for (const id of nodeIds(code.nodes)) if (code.nodes[id] !== under[id]) changed.add(id); else same++;
      // A layer node gone is changed too; when every one is there as it was,
      // none is gone, and the layer's ~27,000 needn't be walked again (L215c2).
      if (same !== sizeOf(under)) for (const id of nodeIds(under)) if (code.nodes[id] === undefined) changed.add(id);
    }
    changedOnLayer.set(code.nodes, { layer, changed });
  }
  return changed;
}

export function scanningOnLayer<T>(code: Code, step: () => T): T {
  const layer = layers.get(code);
  if (!layer || derived.has(code)) return step();
  const changed = changedFromLayer(code)!;
  derived.set(code, { base: layer, changed, stable: true });
  try { return step(); } finally { derived.delete(code); }
}

// Each node's parent, as a lookup. For a derived program, its base's
// parents, found once, beside those of the nodes changed.
const parentsKept = new WeakMap<Code, (id: Id) => Id | undefined>();
const underParents = new WeakMap<object, Map<Id, Id>>();
const parentsIn = (code: Code): Map<Id, Id> => {
  const m = new Map<Id, Id>();
  for (const n of nodeValues(code.nodes)) for (const c of children(n)) m.set(c, n.id);
  return m;
};
export function parentLookup(code: Code): (id: Id) => Id | undefined {
  const from = derived.get(code);
  if (!from && kept.has(code)) { let p = parentsKept.get(code); if (!p) { const m = parentsIn(code); parentsKept.set(code, (p = (id) => m.get(id))); } return p; }
  if (!from) {
    // Nodes over others (which never change): theirs found once, beside
    // those of the nodes it holds itself (a lowering's ~20 lookups each
    // walked greenhouse-page's 50,000 nodes).
    const under = nodesUnder(code.nodes);
    if (!under) { const m = parentsIn(code); return (id) => m.get(id); }
    let below = underParents.get(under);
    if (!below) underParents.set(under, (below = parentsIn({ nodes: under, defs: [] })));
    const raw = rawNodes(code.nodes), own = new Set(Object.keys(raw)), mine = new Map<Id, Id>();
    for (const id of own) { const n = raw[id]; if (n) for (const c of children(n)) mine.set(c, id); }
    const b = below;
    return (id) => { const p = mine.get(id); if (p !== undefined) return p; const q = b.get(id); return q !== undefined && !own.has(q) ? q : undefined; };
  }
  // A base itself derived (a program on the library's layer, the base of
  // a palette's fillings) is looked up through its own base in turn, once
  // one of its nodes is asked for (every library node's parent took 80 ms
  // of a cold `ters check`, which asked for none).
  const base = from.base;
  let under = parentsKept.get(base);
  const mine = new Map<Id, Id>();
  for (const id of from.changed) { const n = code.nodes[id]; if (n) for (const c of children(n)) mine.set(c, id); }
  const below = (id: Id) => { if (!under) parentsKept.set(base, (under = parentLookup(base))); return under(id); };
  return (id) => { if (mine.has(id)) return mine.get(id); if (base.nodes[id] === undefined) return undefined; const p = below(id); return p !== undefined && !from.changed.has(p) ? p : undefined; };
}
// The refs to f in a version and those under it, each version's own read
// once. In no set order, and one a version hides may be named still: read
// again by its id.
const ownRefs = new WeakMap<object, Map<Id, Id[]>>();
export function refsTo(nodes: Record<Id, Node>, f: Id): Id[] {
  const out = new Set<Id>();
  for (let at: Record<Id, Node> | undefined = nodes; at; at = nodesUnder(at)) {
    let m = ownRefs.get(at);
    if (!m) {
      m = new Map();
      for (const id of ownNodeIds(at)) { const n = at[id]; if (n?.kind === "ref") { let rs = m.get(n.target); if (!rs) m.set(n.target, (rs = [])); rs.push(id); } }
      ownRefs.set(at, m);
    }
    for (const id of m.get(f) ?? []) out.add(id);
  }
  return [...out];
}
// The ids of the nodes `keep` picks, `kind` naming the pick. For a derived
// program: its base's (scanned once), those still there and still picked,
// and the changed nodes picked (E103d: a whole check of each palette offer
// scanned the ~10,000 nodes twice).
// `kinds`: the kinds of node `keep` may pick, the rest never looked at.
export function nodesWhere(code: Code, kind: string, keep: (n: Node) => boolean, kinds?: readonly Kind[]): Id[] {
  const from = derived.get(code);
  if (!from && kept.has(code)) return picksOf(code, kind, keep).slice();
  if (!from) return (kinds ? nodesOfKinds(code, kinds) : nodeValues(code.nodes)).filter(keep).map((n) => n.id);
  const base = picksOf(from.base, kind, keep);
  const out = from.stable || from.same ? without(base, from.changed) : base.filter((id) => !from.changed.has(id) && code.nodes[id] && keep(code.nodes[id]));
  for (const id of from.changed) if (code.nodes[id] && keep(code.nodes[id])) out.push(id);
  return out;
}
