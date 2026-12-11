// together and race on JavaScript, WebAssembly and C (C412): the
// programs of branches-programs.ts after the first twelve, which
// branches-wasm.test.ts runs.

import { test } from "node:test";
import { programs, runAll } from "./branches-programs.ts";

test("together and race on JavaScript, WebAssembly and C run their branches by time, as the evaluator does (C412, the rest)", () => {
  runAll(programs.slice(12));
});
