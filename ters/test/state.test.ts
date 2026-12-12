// State (L16, std.ts State, the prelude's with state): get state and put
// state answered by a handler written in the language. Evaluated and
// compiled give the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { compiledMain } from "../../compiler/src/core-js.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { runMain } from "../src/lang/run.ts";
import { PIPE_OPS, S, SHOW_ANY, STATE_OPS } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";
import { B } from "../src/prelude.ts";
const L = (name: string) => LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === name)!;


async function both(lines: (k: Lang) => Id[], plain = false): Promise<[string[], string[] | string]> {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(...lines(k).map((v) => k.call(S.print, plain ? k.call(SHOW_ANY, v) : k.call(S.first, k.thunk(() => k.call(SHOW_ANY, v)), k.thunk(() => k.lit("none"))))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const ran: string[] = [];
  runMain(code, info, main, { print: (s) => ran.push(s), names });
  // Or why the core IR doesn't compile it yet (C137's gaps).
  const compiled: string[] = [];
  try { compiledMain(code, info, names, { print: (s: string) => compiled.push(s) } as never); } catch (e) { return [ran, (e as Error).message]; }
  return [ran, compiled];
}

test("the types", () => {
  const info = infer(base({ nodes: {}, defs: [] }), baseNames({}), undefined, checkOptions);
  const t = (n: string) => showType(info.subst.zonk(info.typeOf.get(L(n))!), baseNames({}));
  assert.equal(t("with state"), "(a, () -[State a, e]-> b) -[e]-> (b, a)");
});

test("with state passes the state from each operation to the rest", async () => {
  const lines = (k: Lang) => {
    const get = () => k.call(STATE_OPS.get), put = (v: Id) => k.call(STATE_OPS.put, v);
    return [
      k.call(L("with state"), k.lit(0), k.thunk(() => k.seq(put(k.call(B.add, get(), k.lit(1))), put(k.call(B.mul, get(), k.lit(10))), k.call(B.add, get(), k.lit(5))))),
      k.call(L("with state"), k.lit(0), k.thunk(() => k.seq(k.call(L("map"), k.list(k.lit(1), k.lit(2), k.lit(3)), k.fn(["x"], (x) => k.call(L("change state"), k.fn(["s"], (s) => k.call(B.add, s, x))))), k.lit("summed")))),
      k.call(L("with state"), k.lit("unused"), k.thunk(() => k.lit(7))),
    ];
  };
  const [ran] = await both(lines);
  const want = ["(15, 10)", '("summed", 6)', '(7, "unused")'];
  assert.deepEqual(ran, want);
  // Compiled too (I504). The second's numbers have no type here (this
  // harness doesn't default literals as a program's load does, so the
  // state's show isn't chosen): compiler/test/with-state-compiled.test.ts
  // runs it as a program on every target.
  const [, compiled] = await both((k) => { const [a, , c] = lines(k); return [a, c]; });
  assert.deepEqual(compiled, [want[0], want[2]]);
});

// State inside a search: the search's row goes inside the row around it,
// and an effect in both is the same one, so what it holds is the same
// type. It wasn't tied (I822): `with state(0, …)` took put state("a")
// inside a first, and with state([], …)'s list stayed of no known type,
// which native printed as Float64s (its Ints).
test("State inside a search holds what the with state around it holds (I822)", () => {
  const check = (inner: (k: Lang) => Id, init: (k: Lang) => Id) => {
    const k = new Lang(LIBRARY.code);
    const main = k.def("main");
    let at = "" as Id;
    k.define(main, k.thunk(() => (at = k.call(L("with state"), init(k), k.thunk(() => k.call(S.first, k.thunk(() => k.seq(k.call(STATE_OPS.put, inner(k)), k.lit(1))), k.thunk(() => k.lit(0))))))));
    const code = base(k.code), names = baseNames(k.names);
    const info = infer(code, names, undefined, checkOptions);
    return { errors: info.errors.map((e) => e.message), type: showType(info.subst.zonk(info.typeOf.get(at)!), names) };
  };
  assert.match(check((k) => k.lit("a"), (k) => k.lit(0)).errors.join("\n"), /what State holds/);
  const listed = check((k) => k.list(k.lit("x")), (k) => k.list());
  assert.deepEqual(listed.errors, []);
  assert.match(listed.type, /, List Text\)$/);
});

// Send, Receive and piped (L64): the producer goes on only when the
// consumer asks, so their prints interleave.
test("piped: each receive takes the producer's next item, none once it has finished", async () => {
  const [ran, compiled] = await both((k) => {
    const send = (x: number) => k.seq(k.call(S.print, k.lit(`sends ${x}`)), k.call(PIPE_OPS.send, k.lit(x)));
    const producer = k.thunk(() => k.seq(send(1), send(2), k.call(S.print, k.lit("producer done"))));
    // total(acc) = match receive() | some(x) → total(acc + x) | none → acc
    const total = k.def("total");
    k.define(total, k.fn(["acc"], (acc) => k.match(k.call(PIPE_OPS.receive), [
      { variant: "std.optional.some", names: ["x"], body: ([x]) => k.seq(k.call(S.print, k.call(S.concat, k.lit("got "), k.call(S.show, x))), k.call(total, k.call(B.add, acc, x))) },
      { variant: "std.optional.none", names: [], body: () => acc },
    ])));
    return [k.call(L("piped"), producer, k.thunk(() => k.call(total, k.lit(0))))];
  }, true);
  const want = ["sends 1", "got 1", "sends 2", "got 2", "producer done", "3"];
  assert.deepEqual(ran, want);
  // A core IR gap (C137).
  assert.match(compiled as string, /takes or gives a function with effects \(Console, Send\)/);
});

// Under a search each path has its own state (I583c, Ersagun's card
// 12-12): the with state inside all starts every path from 0, so adding
// 1, 2 or 3 gives 1, 2, 3, not 1, 3, 6. A search inside the with state
// shares the one state, path after path, as before.
test("with state inside all gives each path its own state (I583c)", async () => {
  const [ran] = await both((k) => {
    const get = () => k.call(STATE_OPS.get), put = (v: Id) => k.call(STATE_OPS.put, v);
    // The choice is made before the state is read: x = one of([1, 2, 3]),
    // then put state(get state() + x).
    const add = () => k.call(k.fn(["x"], (x) => k.seq(put(k.call(B.add, get(), x)), get())), k.call(S.oneOf, k.list(k.lit(1), k.lit(2), k.lit(3))));
    return [
      k.call(S.all, k.thunk(() => k.call(L("with state"), k.lit(0), k.thunk(add)))),
      k.call(L("with state"), k.lit(0), k.thunk(() => k.call(S.all, k.thunk(add)))),
    ];
  }, true);
  assert.deepEqual(ran, ["[(1, 1), (2, 2), (3, 3)]", "([1, 3, 6], 6)"]);
});
