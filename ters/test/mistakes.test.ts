// One ordinary mistake in a program that is otherwise right: what the
// checker says of it. Each was found by making one mistake at a time in
// the example programs: it was accepted, stopped the checker, or was said
// somewhere else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isCall, type Id, type NodeOf } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { NUMBER } from "../src/lang/types.ts";
import { ARITH, CONS, DIVIDE, NIL, S, TRUE } from "../src/lang/std.ts";

// The errors, each with the name of the definition or the input it is at.
const said = (build: (k: Lang) => void, k = new Lang()): string[] => {
  build(k);
  return infer(base(k.code), baseNames(k.names)).errors.map((e) => e.message);
};

test("an input left out is said when the one given is a number reached by name", () => {
  // turn = 2 · 3.14; turn · 220 with the 220 left out.
  const step = said((k) => k.define(k.def("wave"), k.let("turn", k.call(ARITH.mul, k.lit(2), k.lit(3.14)), (turn) => k.call(ARITH.mul, turn))));
  assert.deepEqual(step, ["multiply takes 2 inputs, given 1"]);
  // A definition that is a number.
  const named = said((k) => { const won = k.def("won"); k.define(won, k.lit(600)); k.define(k.def("over"), k.call(S.equal, k.x(won))); });
  assert.deepEqual(named, ["equal takes 2 inputs, given 1"]);
});

test("a pair given for two inputs is still both of them", () => {
  // Twice the pair, through a step: what it is twice of isn't a number.
  assert.deepEqual(said((k) => k.define(k.def("twice as long"), k.fn(["sides"], (sides) => k.let("longer", k.call(ARITH.mul, k.lit(2), sides), (longer) => k.call(ARITH.mul, longer))))), []);
  assert.deepEqual(said((k) => k.define(k.def("area"), k.fn(["sides"], (sides) => k.call(ARITH.mul, sides)))), []);
});

// The checker's later parts (units, what ends, what runs backwards) read a
// program that the first part has already found an error in.
test("a case given too few or too many inputs in a recursive function is said, not a crash", () => {
  for (const wrong of [(k: Lang, rest: Id) => k.call(CONS, rest), (k: Lang, rest: Id) => k.call(CONS, k.lit(1), rest, k.lit(5))]) {
    const got = said((k) => {
      // kept(xs): xs with each 0 left out, where one arm is written wrong,
      // and both, which ends because kept(t) is no longer than t.
      const kept = k.def("kept"), both = k.def("both");
      k.define(kept, k.fn(["xs"], (xs) => k.match(xs, [
        { variant: NIL, names: [], body: () => k.x(NIL) },
        { variant: CONS, names: ["h", "t"], body: ([h, t]) => k.if(k.call(S.equal, h, k.lit(0)), k.call(CONS, h, k.call(kept, t)), wrong(k, k.call(kept, t))) },
      ])));
      k.define(both, k.fn(["xs"], (xs) => k.match(xs, [
        { variant: NIL, names: [], body: () => k.lit(0) },
        { variant: CONS, names: ["h", "t"], body: ([, t]) => k.call(both, k.call(kept, t)) },
      ])));
    });
    assert.equal(got.length, 1, got.join("; "));
    assert.match(got[0], /^cons takes 2 inputs/);
  }
});

test("a name that points at nothing is said once, not a crash", () => {
  const gone = (k: Lang): Id => { const id = k.x(S.not); k.code.nodes[id] = { id, kind: "ref", target: "gone" }; return id; };
  const applied = (k: Lang, x: Id): Id => { const id = k.call(S.not, x), n = k.code.nodes[id]; if (isCall(n)) k.code.nodes[n.fn] = { id: n.fn, kind: "ref", target: "gone" }; return id; };
  const seconds = (k: Lang): Id => { const id = k.lit(2); k.code.nodes[id] = { id, kind: "lit", value: 2, unit: { s: 1 } }; return id; };
  const units = (part: (k: Lang, x: Id) => Id) => said((k) => k.define(k.def("p"), k.fn(["x"], (x) => k.call(ARITH.add, seconds(k), part(k, x)))));
  assert.deepEqual(units((k) => gone(k)), ["points at nothing"]);
  assert.deepEqual(units((k, x) => applied(k, x)), ["points at nothing"]);
  // In a relation, whose direction is worked out.
  for (const part of [gone, applied]) {
    const got = said((k) => { const d = k.def("double"); k.define(d, k.fn(["a", "b"], (a, b) => k.call(S.equal, b, part(k, a)))); k.results(d, "b"); });
    assert.equal(got[0], "points at nothing");
  }
});

test("what leans on a definition with an error of its own says nothing more", () => {
  const nothing = (k: Lang): Id => { const id = k.x(S.not); k.code.nodes[id] = { id, kind: "ref", target: "gone" }; return id; };
  // double: b = gone(a, 1), a name that points at nothing; one runs it
  // backwards, and its own result can't be found either.
  const got = said((k) => {
    const d = k.def("double");
    k.define(d, k.fn(["a", "b"], (a, b) => {
      const sum = k.call(ARITH.add, a, k.lit(1)), n = k.code.nodes[sum];
      if (isCall(n)) n.fn = nothing(k);
      return k.call(S.equal, b, sum);
    }));
    k.results(d, "b");
    const [a, b] = (k.code.nodes[(k.code.nodes[d] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
    k.define(k.def("half of ten"), k.call(S.first, k.thunk(() => k.solve(d, { [b]: k.lit(10), out: k.x(TRUE) }, { [a]: "a" }, (found) => found[a])), k.thunk(() => k.lit(0))));
  });
  assert.deepEqual(got, ["points at nothing"]);
  // A Choice that is open because the definition it comes from is wrong.
  const open = (missing: boolean) => said((k) => {
    const half = k.def("half");
    k.define(half, k.fn(["x"], (x) => k.call(DIVIDE, x, missing ? nothing(k) : x)));
    k.define(k.def("p"), k.fn(["y"], (y) => k.call(S.print, k.call(S.show, k.call(half, y)))));
  });
  assert.equal(open(false).filter((m) => m.includes("while a Choice is open")).length, 1, open(false).join("; "));
  assert.ok(!open(true).some((m) => m.includes("while a Choice is open")), open(true).join("; "));
});

// A record of one number, and another, each with its field.
const two = (k: Lang) => {
  const made = (name: string) => { const field = `of ${name.toLowerCase()}`, t = k.type(name, [], [[name.toLowerCase(), [[field, () => k.tref(NUMBER)]]]]); return { of: t.f[`${name.toLowerCase()}.${field}`], make: t.v[name.toLowerCase()] }; };
  return { bird: made("Bird"), sky: made("Sky") };
};

test("one wrong use of an input is said, not the right ones after it", () => {
  const plus = (k: Lang, a: Id, b: Id) => k.call(ARITH.add, a, b);
  for (const wrongAt of [0, 1, 2]) {
    const got = said((k) => {
      const { bird, sky } = two(k);
      const use = (x: Id, i: number) => k.call(i === wrongAt ? bird.of : sky.of, x);
      k.define(k.def("p"), k.fn(["s"], (s) => plus(k, plus(k, use(s, 0), use(s, 1)), use(s, 2))));
    });
    assert.equal(got.length, 1, got.join("; "));
    assert.match(got[0], wrongAt === 0 ? /^of bird needs Bird here, and s is Sky in its 2 other uses$/ : /^of bird needs Bird here, got Sky$/);
  }
});

test("one wrong item of a written list is said, not the others", () => {
  for (const wrongAt of [0, 2]) {
    const got = said((k) => k.define(k.def("p"), k.list(...[0, 1, 2].map((i) => i === wrongAt ? k.lit("x") : k.x(TRUE)))));
    assert.deepEqual(got.map((m) => m.replace(/^.*? needs/, "needs")), ["needs Bool here, got Text"]);
  }
});

test("a wrong use in a definition is said there, not at each of its callers", () => {
  const said3 = (callers: number) => said((k) => {
    const { bird, sky } = two(k), d = k.def("seen");
    k.define(d, k.fn(["s"], (s) => k.call(bird.of, s)));
    for (let i = 0; i < callers; i++) k.define(k.def(`caller ${i}`), k.call(d, k.call(sky.make, k.lit(1))));
  });
  assert.deepEqual(said3(3), ["of bird needs Bird here, and s is Sky where seen is called"]);
  // One caller alone is as likely the wrong one, and is what is said.
  assert.deepEqual(said3(1), ["seen needs Bird here, got Sky"]);
});

test("a wrong type given to a step is said by the step's name", () => {
  const got = said((k) => k.define(k.def("p"), k.let("much", k.lit("x"), (much) => k.call(ARITH.add, much, k.lit(1)))));
  assert.equal(got.length, 1, got.join("; "));
  assert.match(got[0], /^much needs .* here, got Text$/);
});

test("acting while a Choice is open is said where it happens, not again at each caller", () => {
  const got = said((k) => {
    const half = k.def("half"), shown = k.def("shown"), main = k.def("main");
    k.define(half, k.fn(["x"], (x) => k.call(DIVIDE, k.lit(1), x)));
    k.define(shown, k.fn(["y"], (y) => k.call(S.print, k.call(S.show, k.call(half, y)))));
    k.define(main, k.fn(["z"], (z) => k.call(shown, z)));
    k.define(k.def("all"), k.fn(["z"], (z) => k.call(main, z)));
  });
  assert.equal(got.length, 1, got.join("; "));
  assert.match(got[0], /^shown does Console while a Choice is open/);
});

test("two inputs swapped are said once", () => {
  const got = (swapped: boolean) => said((k) => {
    const { bird, sky } = two(k), d = k.def("seen");
    k.define(d, k.fn(["b", "s"], (b, s) => k.call(ARITH.add, k.call(bird.of, b), k.call(sky.of, s))));
    const b = k.call(bird.make, k.lit(1)), s = k.call(sky.make, k.lit(1));
    k.define(k.def("p"), swapped ? k.call(d, s, b) : k.call(d, k.x(TRUE), b));
  });
  assert.deepEqual(got(true), ["seen needs Bird here, got Sky: inputs 1 and 2 look swapped"]);
  // Two inputs wrong that don't fit the other way round are both said.
  assert.equal(got(false).length, 2);
});

test("one wrong use in a function given to map is said once, in the function", () => {
  const map = LIBRARY.code.defs.find((d) => LIBRARY.names[d] === "map")!;
  const got = said((k) => {
    const { bird, sky } = two(k);
    k.define(k.def("p"), k.call(map, k.list(k.call(sky.make, k.lit(1))), k.fn(["s"], (s) => k.call(ARITH.add, k.call(bird.of, s), k.call(sky.of, s)))));
  }, new Lang(LIBRARY.code));
  assert.deepEqual(got, ["of bird needs Bird here, and s is Sky in its 2 other uses"]);
});

// I2103: it was called "this function" in the message that says it is none.
test("something called that has no name is said to be no function", () => {
  const called = (f: (k: Lang) => Id) => said((k) => k.define(k.def("f"), k.fn(["x"], (x) => k.call(f(k), x))));
  assert.deepEqual(called((k) => k.int(3)), ["this is Int, not a function"]);
  assert.deepEqual(called((k) => k.if(k.true, k.lit("a"), k.lit("b"))), ["this is Text, not a function"]);
});
