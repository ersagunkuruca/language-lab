// together and race on JavaScript, WebAssembly and C (C412): the
// second eight programs of branches-programs.ts, between those of
// branches-wasm.test.ts and branches-wasm-3.test.ts.

import { test } from "node:test";
import { programs, runAll } from "./branches-programs.ts";

test("together and race on JavaScript, WebAssembly and C run their branches by time, as the evaluator does (C412, the second eight)", () => {
  runAll(programs.slice(8, 16));
});
