// Whether some value makes a condition true (relate.ts decided, L436): yes
// and no only where that is certain, and unknown for what the solver leaves
// open. It said yes to everything left open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { NodeOf } from "../src/model.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { decided } from "../src/lang/relate.ts";
import { newDefinition } from "../src/lang/toplevel.ts";
import { Session } from "../mcp/session.ts";
import * as T from "../../editor/typed.ts";

function some(condition: string): string {
  const made = newDefinition(LIBRARY.code, baseNames({}), "asked", { kind: "function", params: [] });
  assert.ok(made.ok);
  const def = made.code.defs.at(-1)!, hole = (made.code.nodes[(made.code.nodes[def] as NodeOf<"def">).body!] as NodeOf<"lambda">).body;
  const r = T.fillValue(made.code, made.names, T.infer(made.code, baseNames(made.names)), hole, `for some(${condition})`, def);
  assert.ok(r.ok, r.ok ? "" : r.reason);
  const code = r.code, names = baseNames(r.names), info = infer(code, names, undefined, checkOptions);
  const call = code.nodes[hole];
  assert.ok(call?.kind === "call" && call.args);
  const lambda = call.args[0]!;
  assert.equal(code.nodes[lambda]?.kind, "lambda");
  return decided(code, { k: "closure", lambda, env: new Map() }, { info, names });
}

const CASES: Record<string, [string, string][]> = {
  "fractions": [
    ["(x) => x > 3.5 and x < 2.5", "no"],
    ["(x) => x > 2.5 and x < 3.5", "yes"],
    ["(x) => x > 2.5 and x < 2.5", "no"],
    ["(x) => x >= 2.5 and x <= 2.5", "yes"],
    ["(x) => not (x = 3.5)", "yes"],
    ["(x) => not (x = 3.5) and not (x < 3.5) and not (x > 3.5)", "no"],
    ["(x, y) => x + y = 10.5", "yes"],
    ["(x, y) => x + y = 10.5 and x < 1.5 and y < 9.0", "no"],
    ["(x, y) => x + y = 10.5 and x < 1.5 and y < 9.5", "yes"],
  ],
  "Ints": [
    ["(x) => x > 3 and x < 5", "yes"],
    ["(x) => x > 3 and x < 4", "no"],
    ["(x) => x * 2 > 3 and x * 2 < 5", "yes"],
    ["(x) => x * 2 > 4 and x * 2 < 6", "no"],
    ["(x) => not (x = 3) and x > 2 and x < 4", "no"],
    ["(x) => not (x = 3) and x > 2 and x < 5", "yes"],
    ["(x, y) => 2 * x + 2 * y = 1", "no"],
    ["(x, y) => 2 * x + 2 * y = 4", "yes"],
    ["(x, y) => x + y = 10 and x < y", "yes"],
    ["(x, y) => 3 * x + 5 * y = 1 and x > 0 and y > 0", "no"],
  ],
  "Float64s": [
    ["(x) => x > as float64(3.5) and x < as float64(2.5)", "no"],
    ["(x) => x > as float64(2.5) and x < as float64(3.5)", "yes"],
    ["(x, y) => x + y = as float64(10.5) and x < as float64(1.5) and y < as float64(8.5)", "no"],
  ],
  "one inside another": [
    ["(x) => x > 1.5 and for some((y) => y > 2.5 and x + y = 4.5) = yes", "yes"],
    ["(x) => x > 2.5 and for some((y) => y > 2.5 and x + y = 4.5) = yes", "no"],
    ["(x) => x > 1.5 or for some((y) => y = x and y < 0.5) = yes", "yes"],
    // What the one inside can't tell, the one outside can't either.
    ["(x) => x < 1.5 and for some((y) => y * y < y - 1.0) = yes", "unknown"],
    ["(x) => x < 1.5 and not (for some((y) => y * y < y - 1.0) = yes)", "unknown"],
  ],
  "one of two unknowns compared": [
    ["(x, y) => x <= 4.5", "yes"],
    ["(x, y) => x > 2.5 and x <= 2.5", "no"],
    ["(x, y) => x >= -4.5 and x <= 4.5 and y >= -4.5 and y <= 4.5 and x + y = 8.5", "yes"],
    ["(x, y) => x >= -4.5 and x <= 4.5 and y >= -4.5 and y <= 4.5 and x + y = 9.5", "no"],
    ["(x, y) => x >= as float64(1.5) and y > as float64(2.5)", "yes"],
  ],
  "what isn't linear": [
    ["(x) => x * x < -1.5", "no"],
    ["(x, y) => x * x + y * y = -1", "no"],
    ["(x) => x * x < 1.5", "yes"],
    ["(x) => x * x > 1.5 and x < 0.5", "yes"],
    ["(x, y) => x * x + y * y = 25", "yes"],
    ["(x, y) => x * y = 7.5 and x + y > 8.0", "yes"],
    ["(x) => x * x < as float64(1.5) and x > as float64(0.5)", "yes"],
    // No value does, but only every one of them would show it.
    ["(x) => x * x < x - 1.0", "unknown"],
    // Every Int in the range was tried.
    ["(x, y) => x >= 0 and x <= 9 and y >= 0 and y <= 9 and x * y = 77", "no"],
    ["(x, y) => x >= 0 and x <= 9 and y >= 0 and y <= 9 and x * y = 56 and x < y", "yes"],
    ["(x, y) => x > 1 and y > 1 and x * y = 77 and x < y", "yes"],
    // 3 · y = 3 · y says nothing of y, and a root was looked for that reads y.
    ["(x, y, z) => z >= -4 and z <= 4 and y >= -4 and y <= 4 and x >= -4 and x <= 4 and (y * z + y - z = 6 or 3 * y = 3 * y)", "yes"],
    // An Int pinned to a fraction, and an equation left with no unknown.
    ["(x, y, z) => x >= -4 and x <= 4 and y >= -4 and y <= 4 and z >= -4 and z <= 4 and 3 * x + y - z + 2 = 0 and y * z + 5 * y + z = y * z - 5", "no"],
    ["(x, y) => x >= -4 and x <= 4 and y >= -4 and y <= 4 and (2 * y = x * y - y or 3 * x + 3 * y <= 5 * x) and 5 * x - y - 6 = -3 and y = y * y + 2 * y + 1", "no"],
  ],
  "other values": [
    ["(x) => x = x", "yes"],
    ["(x) => join text(x, \"a\") = \"ba\"", "yes"],
    ["(x) => join text(x, \"a\") = \"bb\"", "no"],
  ],
};
for (const [kind, cases] of Object.entries(CASES)) test(`some value: ${kind}`, () => {
  assert.deepEqual(cases.map(([c]) => [c, some(c)]), cases);
});

// for some itself: its answer is a Verdict, and `= yes` makes a Bool of it,
// false where the solver can't tell.
test("for some answers yes, no or unknown, and a relation asks for its yes", () => {
  const s = new Session(join(import.meta.dirname, "../examples/physics"));
  const says: [string, string][] = [
    ["for some((x) => x > 2.5 and x < 3.5)", "yes : Verdict"],
    ["for some((x) => x > 3.5 and x < 2.5)", "no : Verdict"],
    ["for some((x) => x * x < x - 1.0)", "unknown : Verdict"],
    ["for some((x) => x > 2.5 and x < 3.5) = yes", "true : Bool"],
    ["for some((x) => x * x < x - 1.0) = yes", "false : Bool"],
  ];
  for (const [asked, want] of says) assert.equal(s.eval(asked), `= ${want}`, asked);
  assert.match(s.eval("all(() => inverse((v) => for some((x) => x + v = 3 and x = 1) = yes, true))"), /^= \[2\]/);
  // Whether there is none can't be said while v is open.
  assert.throws(() => s.eval("all(() => inverse((v) => for some((x) => x + v = 3 and x = 1), no))"), /can't be no or unknown/);
});
