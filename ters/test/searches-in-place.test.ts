// I491: a search given by name, all(odd), count(odd), first(odd, else
// …), written in place as () => odd() before the compilers lower it
// (searches-in-place.ts); they refused one not written in place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCoreJs, lowerCore } from "../../compiler/src/core-js.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { runMain } from "../src/lang/run.ts";
import { S, SHOW_ANY } from "../src/lang/std.ts";
import { represented } from "../cli/represented.ts";

test("all, count and first of a search given by name compile as the evaluator runs them", () => {
  const k = new Lang(LIBRARY.code);
  const odd = k.def("odd");
  k.define(odd, k.fn([], () => k.let("x", k.call(S.oneOf, k.listOf(k.int(1), k.int(2), k.int(3))), (x) => k.if(k.equal(x, k.int(2)), k.call(S.fail), x))));
  const two = k.def("two");
  k.define(two, k.fn([], () => k.int(2)));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(SHOW_ANY, k.call("std.tuple3.tuple", k.call(S.all, k.x(odd)), k.call(S.count, k.x(odd)), k.call(S.first, k.x(odd), k.x(two))))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want = runMain(code, info, main, { print: () => {}, names });
  assert.equal(want, "([1, 3], 2, 1)");
  const own = code.defs.filter((d) => !LIBRARY.code.nodes[d]);
  const q = represented({ title: "searches", code, own, names, info, reps: [] }, main, true);
  const core = lowerCore(q.code, q.info, q.names, [main]);
  assert.deepEqual([...core.refused.values()], []);
  assert.equal(loadCoreJs(core)[core.funcs.findIndex((g) => g.def === main && !g.inner)](), want);
});
