// std's Array (BACKLOG C30d, REPRESENTATIONS.md step 5): a list's items side
// by side, read by position. Its builtins run the same in the evaluator and
// in compiled JS, and equal tells arrays of different lengths apart.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { ARRAY_OPS, S, SHOW_ANY } from "../src/lang/std.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import { showType } from "../src/lang/types.ts";
import { arrayTaking, pushBack, pushFront, replaceIn, itemsIn } from "../src/lang/array-view.ts";


test("Array: built, pushed, read by position and turned back into a list, evaluated and compiled", async () => {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  type Id = string;
  const nums = (...xs: number[]) => k.list(...xs.map((x) => k.lit(x)));
  const arr = def("arr", () => k.call(ARRAY_OPS.push, k.call(ARRAY_OPS.of, nums(10, 20, 30)), k.lit(40)));
  const names: string[] = [];
  const show = (name: string, x: () => Id) => { names.push(name); def(name, () => k.call(SHOW_ANY, x())); };
  show("the array", () => k.x(arr));
  show("its length", () => k.call(ARRAY_OPS.length, k.x(arr)));
  show("item 2", () => k.call(S.optional, k.thunk(() => k.call(ARRAY_OPS.at, k.x(arr), k.int(2)))));
  show("item 9", () => k.call(S.optional, k.thunk(() => k.call(ARRAY_OPS.at, k.x(arr), k.int(9)))));
  show("its items", () => k.call(ARRAY_OPS.items, k.x(arr)));
  show("empty", () => k.call(ARRAY_OPS.length, k.call(ARRAY_OPS.empty)));
  show("shorter differs", () => k.call(S.equal, k.call(ARRAY_OPS.of, nums(1)), k.call(ARRAY_OPS.of, nums(1, 2))));
  show("same items", () => k.call(S.equal, k.call(ARRAY_OPS.push, k.call(ARRAY_OPS.of, nums(1)), k.lit(2)), k.call(ARRAY_OPS.of, nums(1, 2))));
  // The two ends (C30d): first, rest and push front.
  show("its first", () => k.call(S.optional, k.thunk(() => k.call(ARRAY_OPS.first, k.x(arr)))));
  show("empty's first", () => k.call(S.optional, k.thunk(() => k.call(ARRAY_OPS.first, k.call(ARRAY_OPS.empty)))));
  show("its rest", () => k.call(ARRAY_OPS.rest, k.x(arr)));
  show("empty's rest", () => k.call(ARRAY_OPS.length, k.call(ARRAY_OPS.rest, k.call(ARRAY_OPS.empty))));
  show("pushed in front", () => k.call(ARRAY_OPS.pushFront, k.call(ARRAY_OPS.rest, k.x(arr)), k.lit(5)));
  show("the array after", () => k.x(arr));
  const code = base(k.code), nm = baseNames(k.names), info = infer(code, nm, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  assert.match(showType(info.subst.zonk(info.typeOf.get(arr)!), nm), /^Array /);
  const r = makeRunner(code, info, { print: () => {}, names: nm });
  const got = names.map((n) => r.value(code.defs.find((d) => nm[d] === n)!));
  assert.deepEqual(got, ["array [10, 20, 30, 40]", "4", "some(30)", "none", "[10, 20, 30, 40]", "0", "false", "true", "some(10)", "none", "array [20, 30, 40]", "0", "array [5, 20, 30, 40]", "array [10, 20, 30, 40]"]);
  const defs = compiledDefs(code, info, nm, names) as unknown as Record<string, unknown>;
  assert.deepEqual(names.map((n) => (typeof defs[n] === "function" ? (defs[n] as () => Value)() : defs[n])), got);
});

// Ersagun's two-ended buffer (C30d3a): the evaluator's arrays are views, so
// push front, rest and push are constant, and two arrays sharing a buffer
// never see each other's items.
test("the evaluator's arrays share one two-ended buffer: a hundred thousand pushes at the front are quick, shared views stay apart (C30d3a)", async () => {
  const { STD_IMPL, STD_MANY } = await import("../src/lang/std-impl.ts");
  const { ArrayView } = await import("../src/lang/array-view.ts");
  const front = STD_IMPL[ARRAY_OPS.pushFront], back = STD_IMPL[ARRAY_OPS.push], rest = STD_IMPL[ARRAY_OPS.rest];
  const first = STD_MANY[ARRAY_OPS.first], at = STD_MANY[ARRAY_OPS.at], length = STD_IMPL[ARRAY_OPS.length];
  const t0 = performance.now();
  let a = STD_IMPL[ARRAY_OPS.empty]();
  for (let i = 0; i < 100_000; i++) a = front(a, i);
  for (let i = 0; i < 50_000; i++) a = rest(a);
  assert.ok(performance.now() - t0 < 1000, "constant per step");
  assert.equal(length(a), 50_000);
  assert.deepEqual(first(a), [49_999]);
  assert.ok(a instanceof ArrayView);
  // Two arrays made from one: the second copies, and neither changes.
  const base = front(front(STD_IMPL[ARRAY_OPS.empty](), 2), 1);
  const x = front(base, "x"), y = front(base, "y"), z = back(base, "z"), w = back(base, "w");
  assert.deepEqual([x.fields, y.fields, z.fields, w.fields, base.fields], [[3, "x", 1, 2], [3, "y", 1, 2], [3, 1, 2, "z"], [3, 1, 2, "w"], [2, 1, 2]]);
  assert.deepEqual(at(rest(x), 1), [2]);
  assert.deepEqual(rest(STD_IMPL[ARRAY_OPS.empty]()).fields, [0]);
  // A plain { tag, fields } value (read back from JSON) still works.
  assert.deepEqual(front(JSON.parse(JSON.stringify(base)), 0).fields, [3, 0, 1, 2]);
});

test("an array taking a JS array as it is (C401): pushes and replaces copy, the taken one and the first view stay", () => {
  const xs = [1, 2, 3], a = arrayTaking(xs);
  assert.deepEqual(itemsIn(a), [1, 2, 3]);
  const b = pushBack(a, 4), c = pushFront(a, 0), d = replaceIn(a, 1, 9);
  assert.deepEqual([itemsIn(b), itemsIn(c), itemsIn(d), itemsIn(a)], [[1, 2, 3, 4], [0, 1, 2, 3], [1, 9, 3], [1, 2, 3]]);
  assert.deepEqual(itemsIn(arrayTaking([])), []);
});
