// together and race on WebAssembly (C412): without fibers, an await in a
// branch parks the rest of that branch on its together's queue (a frame
// on the module's handler stack), and the queue runs soonest first, the
// command sleeping till each. A together inside a branch parks its rests
// on the outer queue, so the branches of both interleave by time as the
// evaluator's do; race drops the losers' rests; an Abort handler around a
// together catches an abort from a branch, and lets one from the rest
// after it go on outward. Each program prints under Node's WASI, and as a
// native program, what the evaluator prints.

import { test } from "node:test";
import { programs, runAll } from "./branches-programs.ts";

// The first eight programs (branches-programs.ts); the rest are in
// branches-wasm-2.test.ts and branches-wasm-3.test.ts, so each file stays
// well under its time limit (I9057).
test("together and race on JavaScript, WebAssembly and C run their branches by time, as the evaluator does (C412)", () => {
  runAll(programs.slice(0, 8));
});
