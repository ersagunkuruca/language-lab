// Numbers inside a search (run.ts `quickOf`): inside `first`, `optional`,
// `all` and `count` a part that is arithmetic and fields read is worked
// out directly, and whatever it can't say (a division by 0, a choice
// among its inputs, a number that isn't a Float64) goes to the search as
// before. The values must be the ones the search alone gave.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";

test("arithmetic inside a search gives the search's values, where it fails and where it chooses too", () => {
  const dir = mkdtempSync(join(tmpdir(), "search-quick-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const did = (name: string, input: Record<string, unknown>) => { const r = call(name, input); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };
  did("open", { path: dir });
  did("define", { name: "Ray", kind: "type", first: "ray(from: Float64, along: Float64)" });
  did("define", { name: "reach", kind: "function", params: ["r", "wall"] });
  did("replace", { at: "reach", find: "□", text: "first((wall − r.from) / r.along × 2.0 + 1.0, else −1.0)" });
  const cases: [string, string][] = [
    // Fields and four operations, one value.
    ["reach(ray(1.0, 2.0), 5.0)", "5 : Float64"],
    // The division fails part way, so the else is taken.
    ["reach(ray(1.0, 0.0), 5.0)", "-1 : Float64"],
    ["optional(reach(ray(1.0, 0.0), 5.0) / 0.0)", "none : Optional Float64"],
    ["first(sqrt(2.0 × 8.0) + 1.0, else 0.0)", "5 : Float64"],
    // A choice among the inputs: every way is still followed, and a failed one dropped.
    ["all(one of([as float64(1), as float64(2), as float64(0)]) × 2 + 1)", "[3, 5, 1] : List Float64"],
    ["all((as float64(6) + 1) / one of([as float64(1), as float64(0), as float64(2)]) − 1)", "[6, 2.5] : List Float64"],
    ["count((6.0 + 1.0) / one of([1.0, 0.0, 2.0]) − 1.0)", "2 : Int"],
    ["all(reach(ray(one of([0.0, 1.0]), one of([0.0, 4.0])), 9.0))", "[-1, 5.5, -1, 5] : List Float64"],
    // Ints, at the end of their range too.
    ["first(9223372036854775807 + 1 − 1, else 0)", "9223372036854775807 : Int"],
    ["first((7 − 1) / 4 × 3 + 1, else 0)", "5.5 : a where a is a Number, and a has Division"],
    ["first((7 − 1) / 0 × 3 + 1, else 0)", "0 : a where a is a Number, and a has Division"],
  ];
  for (const [text, value] of cases) assert.equal(did("eval", { text }), `= ${value}`, text);
});
