// The spaces module (BACKLOG L424c, CONSTRAINED-VALUES-2026-12-20.md): what
// is only partly known, held as a value. x + y = 10 is a line of pairs; a
// program can keep the line, narrow it by another condition, ask whether
// anything is left and take its values out.
//
// A space holds its condition and nothing solved. Its values are the
// condition run backwards from true, so two conditions narrowed together
// are solved together, by algebra where they are linear, as if they had
// been written as one. Holding a function, a space isn't plain data, so `=`
// between two is a type error: whether two conditions let the same values
// through can't be decided.
//
// Prior art, credited in docs/language/CREDITS.md: Oz's computation spaces
// (Christian Schulte), which make a search's state a value a program can
// narrow and ask about, and CLP(R) (Jaffar and Lassez), which keeps the
// constraints an answer is left with.

import { merge, type Id, type NodeOf } from "../model.ts";
import { prelude } from "../prelude.ts";
import { Lang } from "./dsl.ts";
import { makeModule, publish, type Module } from "./modules.ts";
import { BOOL, PAIR_V, S, std, TRUE, VERDICT_V } from "./std.ts";

export function buildSpaces(pre: Module): Module {
  const k = new Lang(merge(prelude, std, pre.code));
  const inverse = pre.code.defs.find((d) => pre.names[d] === "inverse")!;

  // Its case is private: a space is made by `space where`, so how one is
  // held can change (the linear part as numbers, L424d) with no program
  // that reads it.
  const T = k.type("Space", ["a"], [["space", [["holds", (_, [a]) => k.tfun([k.tref(a)], k.tref(BOOL))]]]]);
  (k.code.nodes[T.v.space] as NodeOf<"variant">).private = true;
  const holds = (s: Id, body: (f: Id) => Id) => k.match(s, [{ variant: T.v.space, names: ["holds"], body: ([f]) => body(f) }]);

  const where = k.def("space where");
  k.define(where, k.fn(["holds"], (f) => k.call(T.v.space, f)));

  const narrowed = k.def("narrowed");
  k.define(narrowed, k.fn(["space", "holds"], (s, g) => holds(s, (f) => k.call(T.v.space, k.fn(["value"], (v) => k.call(S.and, k.call(f, v), k.call(g, v)))))));

  const value = k.def("value in");
  k.define(value, k.fn(["space"], (s) => holds(s, (f) => k.call(inverse, f, k.x(TRUE)))));

  // `for some`, not the first value: a line has no value that is pinned
  // down, and isn't empty.
  const empty = k.def("is empty space");
  k.define(empty, k.fn(["space"], (s) => holds(s, (f) => k.match(k.call(S.exists, f), [
    { variant: VERDICT_V.yes, names: [], body: () => k.x(VERDICT_V.no) },
    { variant: VERDICT_V.no, names: [], body: () => k.x(VERDICT_V.yes) },
    { variant: VERDICT_V.unknown, names: [], body: () => k.x(VERDICT_V.unknown) },
  ]))));

  // Each separate part of the space, as text: a circle crossed by a line is
  // two points.
  const shown = k.def("space text");
  k.define(shown, k.fn(["space"], (s) => holds(s, (f) => k.match(k.call(S.leftOpen, f), [{ variant: PAIR_V, names: ["text", "free"], body: ([t]) => t }]))));

  const free = k.def("free directions");
  k.define(free, k.fn(["space"], (s) => holds(s, (f) => k.match(k.call(S.leftOpen, f), [{ variant: PAIR_V, names: ["text", "free"], body: ([, n]) => k.call(S.valueOf, n) }]))));

  const nearest = k.def("nearest in");
  k.define(nearest, k.fn(["space", "to"], (s, to) => holds(s, (f) => k.call(S.nearest, f, to))));

  const offered = [T.def, where, narrowed, value, empty, shown, free, nearest];
  const comments: Record<Id, string> = {
    [T.def]: "What is only partly known: the values a condition lets through, such as the pairs with x + y = 10. Make one with space where. Arithmetic and = don't work on a space: take a value out first.",
    [where]: "The values the condition holds for: space where((x, y) => x + y = 10) is a line of pairs.",
    [narrowed]: "The values of the space that the condition holds for too. The two are solved together: x + y = 10 narrowed by x - y = 4 is the one pair (7, 3).",
    [value]: "Each value in the space, as a search. A value that isn't pinned down is passed over: a line of pairs gives none until it is narrowed.",
    [empty]: "Yes when nothing can be in the space, no when something is, and unknown when the solver can't tell. A line of pairs isn't empty, though none of its values is pinned down.",
    [shown]: "What is left of the space, one text for each separate part of it: (a, b) where a + b = 10 for a line, (7, 3) for a point. The unknowns are lettered in order.",
    [nearest]: "The value in the space nearest to the one given, a record of Float64s: what is left when a point is dragged and the conditions still hold. Exact for lines and planes (to a Float64); on a curve it is the nearest around there. A limit is kept too: with y <= 3 a point dragged past it stops at 3, and with y < 3 just before. No answer when it finds nothing in the space.",
    [free]: "In how many directions a value can still move, for each separate part of the space: 1 for a line, 0 for a point. No answer where it isn't known exactly, which takes linear equations and nothing else.",
  };
  const p = publish(merge(prelude, std, pre.code, k.code), k.names, offered, merge(prelude, std, pre.code));
  if (!p.ok) throw new Error(`the spaces module can't be published: ${p.reason}`);
  const at = (d: Id) => p.rename.get(d)!;
  const notes = Object.fromEntries(Object.entries(comments).map(([d, c]) => [at(d), c]));
  return makeModule("spaces", p.code, p.names, offered.map(at), { ...pre.pins, ...p.pins }, notes, []);
}
