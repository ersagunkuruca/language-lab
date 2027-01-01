// Places where a compiler pass once did work the program doesn't do, or lost
// how it ended: found by fuzz-stops.test.ts, and kept here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { skip } from "./c-harness.ts";
import { differing } from "./fuzz-stops-run.ts";

const CASES: [kind: string, text: string][] = [
  // A second side of and / or that stops, when the first decides.
  ["I3023", "(if z = 1 and y * y < 1.0 then 2 else 5)"],
  ["I3023", "(if z = 1 and compared(y) = 1 then 2 else 5)"],
  ["I3023", "(if z = 1 and length(show(y * y)) = 1 then 2 else 5)"],
  ["I3023", "(if z = 0 or y * y < 1.0 or w < 1.0 then 2 else 5)"],
  ["I3023", "(a = y * y; if z = 1 and a < 1.0 then 2 else if z = 0 or a < 2.0 then 3 else 4)"],
  ["I3023", "counted(0, (if z = 1 and y * y < 1.0 then 2 else 5), 1)"],
  ["I3023", "(if z = 1 and told(z) = 1 then 2 else 5)"],
  ["I3023", "(if z = 0 or told(z) = 1 then 2 else 5)"],
  ["I3023", "(if z = 1 and (if z = 0 then stop with(\"here\") else 4) = 1 then 2 else 5)"],
  ["I3023", "(if z = 0 or (if w < 1.0 then 3 else compared(y)) = 1 then 1 else 2)"],
  ["I3023", "first((if z = 0 or first(missing(z), else missing(z)) = 1 then 1 else 2), else 0 - 9)"],
  ["I3023", "first(sum(map([z, 4], (v1) => v1 + (if z = 0 or first(missing(z), else missing(z)) = 1 then length(ws) else 2))), else 0 - 9)"],
  ["I3023", "(if z = 1 and map size(put(put(empty map, 1, (if z = 0 then stop with(\"here\") else 4)), 1, (z + 9))) = 1 then 2 else 5)"],
  ["I3023", "(if z = 1 and told(z) = 1 and told(z) = 2 then 2 else 5)"],
  ["I3023", "((if z = 0 or (z = 1 and told(z) = 1) then told(z + 2) else 4) + 1)"],
];

test("work that isn't to be done isn't, and how the rest ends isn't lost (I3023)", { skip }, async () => {
  assert.deepEqual(await differing(CASES.map(([kind, text]) => ({ kind, text })), "kept"), []);
});
