// Shared by the tests of spaces (spaces.test.ts, nearest.test.ts).

import assert from "node:assert/strict";
import { loadCoreJs, lowerCore } from "../../compiler/src/core-js.ts";
import { merge, type Id } from "../src/model.ts";
import type { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { checkOptions } from "../src/lang/load.ts";
import { runMain, type Value } from "../src/lang/run.ts";

// Each definition called by the evaluator and as compiled JavaScript.
export function bothWays(k: Lang, defs: Record<string, Id>): [string, (name: string) => Value][] {
  const code = merge(LIBRARY.code, k.code), names = { ...LIBRARY.names, ...k.names }, info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const ir = lowerCore(code, info, names, Object.values(defs)), js = loadCoreJs(ir, { print: () => {} });
  return [
    ["evaluator", (n) => runMain(code, info, defs[n], { print: () => {}, names })],
    ["JavaScript", (n) => {
      assert.equal(ir.refused.get(defs[n]), undefined, n);
      return js[ir.funcs.findIndex((g) => g.name === n && !g.inner && !g.budgeted)]() as Value;
    }],
  ];
}
