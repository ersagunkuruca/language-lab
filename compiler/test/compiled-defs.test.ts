// compiledDefs gives each name asked for the definition that name finds
// (the program's last of that name, as the checker's lookup does), however
// many other names are asked for alongside (I9013).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { INT_OPS } from "../../ters/src/lang/std.ts";
import { compiledDefs } from "../src/core-js.ts";

// Outside review 2026-12-20: two definitions shown as `entry`, and `other`
// calling the first. Asking for `other` too made `entry` the first one, by
// name, where it is the second by id.
test("asking for more definitions never changes which one a name gives", () => {
  const k = new Lang(LIBRARY.code);
  const e1 = k.def("entry"), e2 = k.def("entry"), other = k.def("other");
  k.define(e1, k.fn(["x"], (x) => k.call(INT_OPS.add, x, k.int(1))));
  k.define(e2, k.fn(["x"], (x) => k.call(INT_OPS.add, x, k.int(10))));
  k.define(other, k.fn(["x"], (x) => k.call(INT_OPS.mul, k.call(e1, x), k.int(2))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  for (const exports of [["entry"], ["other", "entry"], ["entry", "other"]]) {
    const defs = compiledDefs(code, info, names, exports) as Record<string, (x: number) => unknown>;
    assert.equal(Number(defs.entry(5)), 15, exports.join(", "));
    if (defs.other) assert.equal(Number(defs.other(5)), 12);
  }
});
