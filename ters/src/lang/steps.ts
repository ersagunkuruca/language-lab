// The steps of an effect (BACKLOG L229b, ANSWERED-LATER.md "The steps of
// an effect"): `steps of E(c)` runs the computation c to its first
// operation of E and gives that operation back as data, with its rest, so
// a program that drives fibers doesn't write the effect twice (a Step type
// whose cases are E's operations again, and a handler that only wraps
// them). The shallow handler's view (Hillerström and Lindley, APLAS 2018;
// OCaml 5's Effect.Shallow), made of what the language has: a type derived
// from E and a deep handler whose cases are generated, no new node kind.
//
// For E's operations op_i(fields_i) returns T_i, `Steps of E` has the
// parameters R (what c gives) and ε (what c does besides E, a row), and
//   - a case per operation, op_i(fields_i, rest: (T_i) -[ε]-> Steps of E R ε),
//   - done(value: R), for a computation that ends without performing.
// A rest's row is ε, c's own less E: it runs a piece of c, from one
// operation to the next, so it has no Diverge c doesn't have. The loop
// that drives the steps is the program's own and keeps its own.
//
// E's operations are answered later (`later`): a case of E given the rest
// is what keeps it. E taken by name, so a computation with two effects can
// be stepped over either.
//
// An effect that takes types (L421: `Send a`, `State s`) gives a Steps
// type that takes them first: `Steps of Send a R ε`, its cases' fields
// typed with the type's own a. An operation with type variables of its own
// (`await(ticket: Ticket a) returns a`) still can't be stepped: its case
// would need a field of every type (rank 2, LANGUAGE.md's known limits).

import type { Code, Id, Node, NodeOf } from "../model.ts";
import type { Names } from "../presentation.ts";
import type { Lang } from "./dsl.ts";

export interface Steps {
  // The type `Steps of E`, its cases by operation, and done.
  type: Id; v: Record<Id, Id>; done: Id;
  // `steps of E`: (() -[E, ε]-> R) -[ε]-> Steps of E R ε.
  steps: Id;
}

// Why E can't be stepped over, or null.
export function cantStep(code: Code, effect: Id, nodeAt: (id: Id) => Node | undefined = (id) => code.nodes[id]): string | null {
  const d = nodeAt(effect);
  const td = d?.kind === "def" && d.body ? nodeAt(d.body) : null;
  if (td?.kind !== "typedef" || !td.effect) return "it isn't an effect";
  const ops = td.variants.map((v) => nodeAt(v) as NodeOf<"variant">);
  if (!ops.length) return "it has no operations";
  const now = ops.find((o) => !o.returns || o.params?.length);
  if (now) return `its operation ${now.id} has no answer, or types of its own (not yet)`;
  return null;
}

// Steps of E written into k's code: the type and the function, made once.
// `known`: names of E's when E is the library's (std.ts's Send).
export function stepsOf(k: Lang, effect: Id, known: Names = {}): Steps {
  const nameOf = (id: Id) => k.names[id] ?? known[id];
  const node = <K extends Node["kind"]>(id: Id) => k.nodeAt(id) as NodeOf<K>;
  const effectName = nameOf(effect) ?? effect;
  const why = cantStep(k.code, effect, (id) => k.nodeAt(id));
  if (why) throw new Error(`can't take the steps of ${effectName}: ${why}`);
  const td = node<"typedef">(node<"def">(effect).body!);
  const ops = td.variants;
  // A type of E's, copied: a node has one place, and E's own parameters
  // are the Steps type's first ones.
  const copy = (t: Id, ps: Id[]): Id => {
    const n = node(t);
    if (n.kind === "tfun") return k.tfun(n.params.map((p) => copy(p, ps)), copy(n.result, ps), [...(n.effects ?? [])]);
    const r = n as NodeOf<"tref">;
    const at = td.params.indexOf(r.target);
    return k.tref(at >= 0 ? ps[at] : r.target, ...r.args.map((a) => copy(a, ps)));
  };
  const own = td.params.map((p) => nameOf(p) ?? "a");
  const n = own.length;
  const T = k.type(`Steps of ${effectName}`, [...own, "R", "e"], [
    ...ops.map((op): [string, [string, (self: Id, ps: Id[]) => Id][]] => {
      const o = node<"variant">(op);
      return [nameOf(op), [
        ...o.fields.map((f): [string, (self: Id, ps: Id[]) => Id] => [nameOf(f) ?? "x", (_, ps) => copy(node<"field">(f).type, ps)]),
        ["rest", (self, ps) => k.tfun([copy(o.returns!, ps)], k.tref(self, ...ps.map((p) => k.tref(p))), [ps[n + 1]])],
      ]];
    }),
    ["done", [["value", (_, ps) => k.tref(ps[n])]]],
  ]);
  const v: Record<Id, Id> = {};
  ops.forEach((op) => (v[op] = T.v[nameOf(op)]));
  const steps = k.def(`steps of ${effectName}`);
  // done(value) made inside the handler, not by a case for the normal
  // finish: the same steps, and what every target lowers already.
  k.define(steps, k.fn(["computation"], (c) => k.handle(k.call(T.v.done, k.call(c)), ops.map((op) => {
    const o = node<"variant">(op);
    const names = [...o.fields.map((f) => nameOf(f) ?? "x"), "rest"];
    return { variant: op, names, body: (xs: Id[]) => k.call(v[op], ...xs) };
  }))));
  return { type: T.def, v, done: T.v.done, steps };
}
