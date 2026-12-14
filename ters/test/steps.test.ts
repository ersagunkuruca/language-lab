// The steps of an effect (BACKLOG L229b, ANSWERED-LATER.md "The steps of
// an effect"): `steps of E(c)` gives c's first operation of E back as
// data with its rest, a case of `Steps of E` per operation plus done. The
// scheduler of later.test.ts written on it, with no Step type of its own.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Id, NodeOf } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { runMain } from "../src/lang/run.ts";
import { stepsOf } from "../src/lang/steps.ts";
import { CONS, NIL, PIPE_OPS, S, UNIT, UNIT_V } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";
import { B } from "../src/prelude.ts";
import { lowerCore, runCoreMain } from "../../compiler/src/core-js.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";


const lib = (name: string) => LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === name)!;

function program(build: (k: Lang) => Id) {
  const k = new Lang(LIBRARY.code);
  const main = build(k);
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const printed: string[] = [];
  const run = () => { runMain(code, info, main, { print: (s) => printed.push(s), names }); return printed; };
  // Compiled JS (compile.ts) and JS from the core IR (L229d).
  const compiled = async () => {
    const out: string[] = [];
    compiledDefs(code, info, names, ["main"], { print: (s: string) => out.push(s) })["main"]();
    return out;
  };
  const core = () => {
    const l = lowerCore(code, info, names, [main]);
    assert.deepEqual([...l.refused.values()], []);
    const out: string[] = [];
    runCoreMain(l, "main", [], { print: (s: string) => out.push(s), names } as never);
    return out;
  };
  return { errors: info.errors.map((e) => e.message), run, compiled, core, type: (d: Id) => showType(info.typeOf.get(d)!, names) };
}
const say = (k: Lang, ...parts: Id[]) => k.call(S.print, parts.length === 1 ? parts[0] : k.text(...parts));

test("a scheduler of two fibers on the steps of Yield: no Step type of its own", async () => {
  let steps = "", first = "";
  const p = program((k) => {
    const Y = k.effect("Yield", [["yield", [], () => k.tref(UNIT), "later"]]);
    const St = stepsOf(k, Y.def);
    steps = St.steps;
    const fiber = k.def("fiber");
    k.define(fiber, k.fn(["name"], (name) => k.thunk(() => k.seq(say(k, name, k.lit("1")), k.call(Y.op.yield), say(k, name, k.lit("2")), k.call(Y.op.yield), say(k, name, k.lit("3"))))));
    // The queue holds what runs a fiber to its next step: at first its
    // steps, then the rest it parked with.
    const schedule = k.def("schedule");
    k.define(schedule, k.fn(["queue"], (q) => k.match(q, [
      { variant: NIL, names: [], body: () => k.x(UNIT_V) },
      { variant: CONS, names: ["next", "others"], body: ([next, others]) => k.match(k.call(next, k.x(UNIT_V)), [
        { variant: St.done, names: ["value"], body: () => k.call(schedule, others) },
        { variant: St.v[Y.op.yield], names: ["rest"], body: ([rest]) => k.call(schedule, k.call(lib("append"), others, k.list(rest))) },
      ]) },
    ])));
    const begin = (name: string) => k.fn(["go"], () => k.call(St.steps, k.call(fiber, k.lit(name))));
    first = k.def("first step");
    k.define(first, k.thunk(() => k.call(St.steps, k.call(fiber, k.lit("a")))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(schedule, k.list(begin("a"), begin("b")))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["a1", "b1", "a2", "b2", "a3", "b3"]);
  assert.deepEqual(await p.compiled(), ["a1", "b1", "a2", "b2", "a3", "b3"]);
  assert.deepEqual(p.core(), ["a1", "b1", "a2", "b2", "a3", "b3"]);
  assert.equal(p.type(steps), "(() -[Yield, e]-> a) -[e]-> Steps of Yield a [e]");
  // A rest's row is the computation's less Yield: Console, no Diverge.
  assert.equal(p.type(first), "() -[Console, e]-> Steps of Yield Unit [Console, e]");
});

// L229e: an effect whose operations are answered now has steps too: the
// generated handler takes the rest, so the rest is kept only there, and a
// handler elsewhere still answers at once.
test("the steps of an effect answered now: Ask stepped, and answered at once elsewhere", async () => {
  const p = program((k) => {
    const A = k.effect("Ask", [["ask", [["question", () => k.tref("type.string")]], () => k.tref("type.string")]]);
    const St = stepsOf(k, A.def);
    const talk = k.def("talk");
    k.define(talk, k.thunk(() => k.seq(say(k, k.lit("hi "), k.call(A.op.ask, k.lit("name"))), say(k, k.lit("from "), k.call(A.op.ask, k.lit("town"))))));
    // Answered by stepping: each question's answer given to its rest.
    const drive = k.def("drive");
    k.define(drive, k.fn(["step"], (st) => k.match(st, [
      { variant: St.done, names: ["value"], body: () => k.x(UNIT_V) },
      { variant: St.v[A.op.ask], names: ["question", "rest"], body: ([q, rest]) => k.call(drive, k.call(rest, k.text(q, k.lit("?")))) },
    ])));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.seq(k.call(drive, k.call(St.steps, k.x(talk))),
      k.handle(k.call(talk), [{ variant: A.op.ask, names: ["question"], body: ([q]) => k.text(q, k.lit("!")) }]))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  const want = ["hi name?", "from town?", "hi name!", "from town!"];
  assert.deepEqual(p.run(), want);
  assert.deepEqual(await p.compiled(), want);
  assert.deepEqual(p.core(), want);
});

test("the editor makes the steps of an effect once, and says why it can't", async () => {
  const { makeSteps } = await import("../src/lang/toplevel.ts");
  const k = new Lang();
  const Y = k.effect("Yield", [["yield", [], () => k.tref(UNIT), "later"]]);
  const r = makeSteps(k.code, k.names, Y.def);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.names[r.select], "steps of Yield");
  assert.ok(r.code.defs.some((d) => r.names[d] === "Steps of Yield"));
  const again = makeSteps(r.code, r.names, Y.def);
  assert.deepEqual(again, { ok: false, reason: "steps of Yield is made already" });
  const T = k.type("Plain", [], [["one", []]]);
  const no = makeSteps(k.code, k.names, T.def);
  assert.equal(no.ok, false);
});

// L421: an effect that takes types has steps too, the Steps type taking
// them first: a program's own `Box a` on every target, and the prelude's
// `steps of Send` (how `piped` holds the producer) on the evaluator; the
// compiled targets don't take std's Send in a function yet (scalar.ts
// libraryOwn), as piped before it.
test("the steps of an effect that takes types: a Box a of the program's own", async () => {
  let made = "";
  const p = program((k) => {
    const Box = k.effect("Box", [["put in", [["item", ([a]) => k.tref(a)]], () => k.tref(UNIT), "later"]], ["a"]);
    const St = stepsOf(k, Box.def);
    made = St.steps;
    const fill = k.def("fill");
    k.define(fill, k.thunk(() => k.seq(k.call(Box.op["put in"], k.lit("x")), k.call(Box.op["put in"], k.lit("y")), k.lit(2))));
    // Each item printed, the rest run on; the value at the end.
    const drive = k.def("drive");
    k.define(drive, k.fn(["step"], (st) => k.match(st, [
      { variant: St.done, names: ["value"], body: ([v]) => say(k, k.lit("done "), k.call(S.show, v)) },
      { variant: St.v[Box.op["put in"]], names: ["item", "rest"], body: ([x, rest]) => k.seq(say(k, x), k.call(drive, k.call(rest, k.x(UNIT_V)))) },
    ])));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(drive, k.call(St.steps, k.x(fill)))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  const want = ["x", "y", "done 2"];
  assert.deepEqual(p.run(), want);
  assert.deepEqual(await p.compiled(), want);
  assert.deepEqual(p.core(), want);
  assert.equal(p.type(made), "(() -[Box a, e]-> b) -[e]-> Steps of Box a b [e]");
});

test("the prelude's steps of Send, driven by hand", () => {
  const p = program((k) => {
    const def = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;
    const T = LIBRARY.code.nodes[(LIBRARY.code.nodes[def("Steps of Send")] as NodeOf<"def">).body!] as NodeOf<"typedef">;
    const [send, done] = T.variants;
    const two = k.def("send two");
    k.define(two, k.thunk(() => k.seq(k.call(PIPE_OPS.send, k.lit(1)), k.call(PIPE_OPS.send, k.lit(2)))));
    const total = k.def("total");
    k.define(total, k.fn(["step", "sum"], (st, sum) => k.match(st, [
      { variant: done, names: ["value"], body: () => sum },
      { variant: send, names: ["item", "rest"], body: ([x, rest]) => k.call(total, k.call(rest, k.x(UNIT_V)), k.call(B.add, sum, x)) },
    ])));
    const main = k.def("main");
    k.define(main, k.thunk(() => say(k, k.call(S.show, k.call(total, k.call(def("steps of Send"), k.x(two)), k.lit(0))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["3"]);
  assert.equal(p.type(LIBRARY.code.defs.find((d) => LIBRARY.names[d] === "steps of Send")!), "(() -[Send a, e]-> b) -[e]-> Steps of Send a b [e]");
});

test("the editor makes the steps of an effect that takes types", async () => {
  const { makeSteps } = await import("../src/lang/toplevel.ts");
  const k = new Lang();
  const Box = k.effect("Box", [["put in", [["item", ([a]) => k.tref(a)]], () => k.tref(UNIT), "later"]], ["a"]);
  const r = makeSteps(k.code, k.names, Box.def);
  assert.ok(r.ok);
  if (r.ok) assert.ok(r.code.defs.some((d) => r.names[d] === "Steps of Box"));
});
